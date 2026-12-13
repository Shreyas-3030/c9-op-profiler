"""Streaming Operator / Odin parser for one GRID VALORANT series feed.

The feed (``val/events_{seriesId}_grid.jsonl.zst``) is decompressed **in memory,
one line at a time**. Nothing is decompressed to disk. The only output is a
small derived JSON summary per series, cached in ``.data_cache/`` (gitignored).

Every rule below comes from ``docs/SCHEMA_NOTES.md``:

* **Sessions.** Each ``grid-started-feed`` starts a fresh session. All
  per-session state (current game, current round, inventories) is reset.
* **Rollbacks.** ``series-!started-game`` removes that game ID completely, and
  any game that is not in the caller's ``valid_game_ids`` allowlist (from
  ``meta/games.csv``, ``session_valid == True``) is dropped at the end.
  Round-level undo events (``game-!started-round``, ``round-!ended-freezetime``,
  ``game-!ended-round``, ``player-!completed-plantBomb``) are reversed.
* **Round clock.** ``elapsed = event.occurredAt - occurredAt(round-ended-freezetime)``.
  A round is live from ``round-ended-freezetime`` until ``game-ended-round``.
  Events in the buy phase or after the round has ended are not attributed to
  the round. Windows: ``0 <= e < 20`` → ``"0-20s"``, ``20 <= e < 40`` →
  ``"20-40s"``, ``e >= 40`` → ``"40s+"``.
* **Loadouts.** Post-buy loadout = full-state inventory at
  ``round-ended-freezetime``. Purchases are never emitted, so acquisition is
  inferred (see ``_infer_acquisition``).
* **Usage.** Operator/Odin kills come from ``actor.stateDelta.round.weaponKills``,
  damage from ``actor.stateDelta.round.damageDealtSources[].source.name``.
* **Positions.** ``actor.state.game.position`` / ``target.state.game.position``
  (cm, ~1 Hz, up to ~1 s stale). Each position is checked against
  ``map.bounds`` before normalisation (see ``check_position``).
* **Guards.** ``game.paused`` on full states and a cross-check against
  ``games[].clock.currentSeconds`` are recorded as QC counters.
"""

from __future__ import annotations

import json
import os
import statistics
from concurrent.futures import ProcessPoolExecutor
from datetime import datetime
from math import hypot
from pathlib import Path
from typing import Any, Iterable, Iterator

try:  # Python 3.14+
    from compression import zstd as _zstd
except ImportError:  # Python <= 3.13: pip install zstandard
    import zstandard as _zstd  # type: ignore[no-redef]

PARSER_VERSION = 3
PROJECT_ROOT = Path(__file__).resolve().parents[1]
CACHE_DIR = PROJECT_ROOT / ".data_cache"

TRACKED_WEAPONS = ("operator", "odin")
WINDOWS = ("0-20s", "20-40s", "40s+")

ROUND_CLOCK_START = 100  # games[].clock.currentSeconds set at round-ended-freezetime
PLANT_CLOCK_START = 45   # ... and at player-completed-plantBomb
CLOCK_TOLERANCE_S = 1.5

# --- coordinate sanity ---------------------------------------------------------
# A position inside map.bounds is "ok". A position outside the bounds, but by at
# most POSITION_SOFT_MARGIN of the bounds' span on each axis, is "soft_oob": it
# is kept (summit's GRID bounds are too tight: ~25% of real positions fall just
# outside them) and its normalised coordinate is clamped to [0, 1] with
# ``clamped = True``. Anything further out (e.g. summit x = -50910 against
# bounds x ∈ [300, 12700]) is "invalid": it is excluded from normalisation,
# heatmaps and geometry, but still counted in QC. Raw bounds are never altered.
POSITION_SOFT_MARGIN = 0.25

# --- Defense setup classification ----------------------------------------------
# Applied to every player holding an Operator/Odin at freeze end on the
# defending side. Deterministic and explainable:
#
# 1. Spawn anchors (per game): the per-axis median of all valid player
#    positions at round-ended-freezetime, separately for the defending and the
#    attacking side. No hand-made map data is used.
# 2. Anchor position: the holder's position at their FIRST COMBAT CONTACT of the
#    live round (first kill/damage they dealt or received). If they had no
#    contact, their first positional live-round event (e.g. an ability cast) is
#    used instead. With neither, the setup is "Unclassified".
# 3. forward_ratio = d(anchor, defender spawn) /
#                    (d(anchor, defender spawn) + d(anchor, attacker spawn))
#    0.0 = standing in the defender spawn, 1.0 = standing in the attacker spawn.
# 4. "Aggressive Forward" if
#       forward_ratio >= AGGRESSIVE_RATIO, or
#       first contact happened in 0-20s and forward_ratio >= EARLY_CONTACT_RATIO.
#    Otherwise "Passive / Anchor".
#
# Calibration (parser v3, all 28 valid Cloud9 series, both teams): 333 defensive
# Operator/Odin setups had forward_ratio median 0.41, p75 0.47, p90 0.53; 92 had
# first contact in 0-20 s. With these thresholds about the top quarter of setups
# are labelled Aggressive Forward. These are geometric labels, not callouts.
AGGRESSIVE_RATIO = 0.50
EARLY_CONTACT_RATIO = 0.40
EARLY_CONTACT_S = 20.0
AGGRESSIVE = "Aggressive Forward"
PASSIVE = "Passive / Anchor"
UNCLASSIFIED = "Unclassified"
SPAWN_MIN_SAMPLES = 5  # freeze-end positions needed per side before a spawn anchor is trusted


# ==============================================================================
# small helpers (pure, unit-tested)
# ==============================================================================

def open_zst(path: Path):
    return _zstd.open(path, "rt", encoding="utf-8")


def iter_envelopes(path: Path) -> Iterator[dict]:
    """Yield one decoded envelope per line, streaming."""
    with open_zst(path) as f:
        for line in f:
            if line.strip():
                yield json.loads(line)


def parse_ts(s: str) -> float:
    return datetime.fromisoformat(s.replace("Z", "+00:00")).timestamp()


def time_window(elapsed: float | None) -> str | None:
    if elapsed is None or elapsed < 0:
        return None
    if elapsed < 20:
        return "0-20s"
    if elapsed < 40:
        return "20-40s"
    return "40s+"


def check_position(pos: dict | None, bounds: dict | None) -> str:
    """Return "ok" | "soft_oob" | "invalid" | "missing" | "no_bounds"."""
    if not isinstance(pos, dict) or not isinstance(pos.get("x"), (int, float)) \
            or not isinstance(pos.get("y"), (int, float)):
        return "missing"
    if not bounds:
        return "no_bounds"
    x, y = pos["x"], pos["y"]
    (x0, y0), (x1, y1) = (bounds["min"]["x"], bounds["min"]["y"]), (bounds["max"]["x"], bounds["max"]["y"])
    if x0 <= x <= x1 and y0 <= y <= y1:
        return "ok"
    mx, my = POSITION_SOFT_MARGIN * (x1 - x0), POSITION_SOFT_MARGIN * (y1 - y0)
    if x0 - mx <= x <= x1 + mx and y0 - my <= y <= y1 + my:
        return "soft_oob"
    return "invalid"


def normalize(pos: dict, bounds: dict) -> tuple[float, float, bool]:
    """Map raw cm to 0..1 using the raw map.bounds; clamp (and flag) soft outliers."""
    x0, y0 = bounds["min"]["x"], bounds["min"]["y"]
    x1, y1 = bounds["max"]["x"], bounds["max"]["y"]
    nx = (pos["x"] - x0) / ((x1 - x0) or 1.0)
    ny = (pos["y"] - y0) / ((y1 - y0) or 1.0)
    cx, cy = min(1.0, max(0.0, nx)), min(1.0, max(0.0, ny))
    return round(cx, 4), round(cy, 4), (cx != nx or cy != ny)


def position_record(pos: dict | None, bounds: dict | None) -> dict:
    status = check_position(pos, bounds)
    rec: dict[str, Any] = {"status": status}
    if status in ("ok", "soft_oob", "no_bounds"):
        rec["x"], rec["y"] = round(pos["x"], 1), round(pos["y"], 1)
    if status in ("ok", "soft_oob"):
        nx, ny, clamped = normalize(pos, bounds)
        rec["nx"], rec["ny"] = nx, ny
        if clamped:
            rec["clamped"] = True
    return rec


def usable(rec: dict | None) -> bool:
    return bool(rec) and rec.get("status") in ("ok", "soft_oob")


def forward_ratio(pos: dict, def_spawn: tuple[float, float], att_spawn: tuple[float, float]) -> float | None:
    d_def = hypot(pos["x"] - def_spawn[0], pos["y"] - def_spawn[1])
    d_att = hypot(pos["x"] - att_spawn[0], pos["y"] - att_spawn[1])
    if d_def + d_att == 0:
        return None
    return d_def / (d_def + d_att)


def classify_setup(ratio: float | None, contact_elapsed: float | None) -> str:
    """Defense setup label (see the module-level heuristic notes)."""
    if ratio is None:
        return UNCLASSIFIED
    if ratio >= AGGRESSIVE_RATIO:
        return AGGRESSIVE
    if contact_elapsed is not None and contact_elapsed < EARLY_CONTACT_S and ratio >= EARLY_CONTACT_RATIO:
        return AGGRESSIVE
    return PASSIVE


def _role_pos(role: dict | None) -> dict | None:
    g = (((role or {}).get("state") or {}).get("game")) or {}
    p = g.get("position") if isinstance(g, dict) else None
    return p if isinstance(p, dict) else None


def _tracked_in(items: Iterable[dict] | None) -> str | None:
    """Return the tracked weapon in an inventory (Operator preferred over Odin)."""
    ids = {(it or {}).get("id") for it in (items or [])}
    for w in TRACKED_WEAPONS:
        if w in ids:
            return w
    return None


def _round_number(target: dict) -> int | None:
    sd = target.get("stateDelta") or {}
    n = sd.get("sequenceNumber")
    if isinstance(n, int):
        return n
    tid = str(target.get("id") or "")
    if tid.startswith("round-"):
        try:
            return int(tid.split("-", 1)[1])
        except ValueError:
            return None
    return None


def _round_delta(role: dict) -> dict:
    sd = role.get("stateDelta") or {}
    return sd.get("round") or sd.get("game") or {}


# ==============================================================================
# streaming state machine
# ==============================================================================

class _Round:
    __slots__ = ("number", "started_at", "fe_at", "plant_at", "ended", "ended_at", "sides", "start_inv",
                 "loadouts", "holders", "dead", "events", "contacts", "first_pos", "winner", "win_type",
                 "paused")

    def __init__(self, number: int, at: float):
        self.number = number
        self.started_at = at
        self.fe_at: float | None = None
        self.plant_at: float | None = None
        self.ended = False
        self.ended_at: float | None = None
        self.sides: dict[str, str] = {}
        self.start_inv: dict[str, str | None] = {}       # player -> tracked weapon at freeze start
        self.loadouts: list[dict] = []                    # freeze-end holders
        self.holders: dict[str, str] = {}                 # live holders: player -> weapon
        self.dead: set[str] = set()
        self.events: list[dict] = []
        self.contacts: dict[str, tuple[float, dict]] = {}   # holder -> (elapsed, raw pos) first combat contact
        self.first_pos: dict[str, tuple[float, dict]] = {}  # holder -> first positional live event
        self.winner: str | None = None
        self.win_type: str | None = None
        self.paused = False


class _Game:
    def __init__(self, game_id: str, session: int):
        self.game_id = game_id
        self.session = session
        self.map: str | None = None
        self.bounds: dict | None = None
        self.team_names: dict[str, str] = {}
        self.agents: dict[str, str] = {}                  # player -> agent id
        self.names: dict[str, str] = {}                   # player -> broadcast name (display only)
        self.team_of: dict[str, str] = {}                 # player -> team id
        self.rounds: dict[int, _Round] = {}
        self.cur: _Round | None = None
        self.prev_end: dict[str, dict] = {}               # player -> {alive, weapon, side} at previous game-ended-round
        self.prev_holders: dict[str, str] = {}            # player -> weapon held at previous freeze end
        self.spawn_samples: dict[str, list[tuple[float, float]]] = {"attacker": [], "defender": []}


class SeriesParser:
    """Feed envelopes in order with ``feed(env)``; call ``summary()`` at the end."""

    def __init__(self, series_id: str, valid_game_ids: set[str] | None = None):
        self.series_id = series_id
        self.valid_game_ids = set(valid_game_ids) if valid_game_ids else None
        self.session = 0
        self.games: dict[str, _Game] = {}
        self.cur_game: _Game | None = None
        self.rolled_back: list[str] = []
        self.qc = {
            "envelopes": 0, "sessions": 0,
            "clock_checks": 0, "clock_mismatches": 0,
            "paused_full_states_in_live_round": 0,
            "tracked_events_buy_phase_dropped": 0, "tracked_events_post_round_dropped": 0,
            "positions": {},  # map -> {status: n}
        }

    # ------------------------------------------------------------------ helpers
    def _game_state(self, ss: dict) -> dict | None:
        if not self.cur_game:
            return None
        for gs in ss.get("games") or []:
            if gs.get("id") == self.cur_game.game_id:
                return gs
        return None

    def _pos(self, raw: dict | None) -> dict:
        g = self.cur_game
        rec = position_record(raw, g.bounds if g else None)
        m = (g.map if g else None) or "?"
        bucket = self.qc["positions"].setdefault(m, {})
        bucket[rec["status"]] = bucket.get(rec["status"], 0) + 1
        return rec

    def _absorb_full_game(self, gs: dict) -> None:
        g = self.cur_game
        m = gs.get("map") or {}
        if m.get("name"):
            g.map = str(m["name"]).lower()
        if m.get("bounds"):
            g.bounds = m["bounds"]
        for team in gs.get("teams") or []:
            tid = str(team.get("id"))
            if team.get("name"):
                g.team_names[tid] = team["name"]
            for p in team.get("players") or []:
                pid = str(p.get("id"))
                g.team_of[pid] = tid
                if p.get("name"):
                    g.names[pid] = p["name"]
                ch = p.get("character") or {}
                if ch.get("id"):
                    g.agents[pid] = str(ch["id"]).lower()

    @staticmethod
    def _players(gs: dict) -> Iterator[tuple[dict, dict]]:
        for team in gs.get("teams") or []:
            for p in team.get("players") or []:
                yield team, p

    # ------------------------------------------------------------------ main entry
    def feed(self, env: dict) -> None:
        self.qc["envelopes"] += 1
        at = parse_ts(env["occurredAt"])
        for e in env.get("events") or []:
            self._event(e, at)

    def _event(self, e: dict, at: float) -> None:
        t = e.get("type") or ""
        actor, target = e.get("actor") or {}, e.get("target") or {}
        ss = e.get("seriesState") or {}  # grid-started-feed has no seriesState key

        # ---- session / game lifecycle -------------------------------------------
        if t == "grid-started-feed":
            self.session += 1
            self.qc["sessions"] = self.session
            self.cur_game = None
            return
        if t == "series-started-game":
            gid = str(target.get("id"))
            self.cur_game = self.games[gid] = _Game(gid, self.session or 1)
        elif t == "series-!started-game":
            gid = str(target.get("id"))
            self.rolled_back.append(gid)
            self.games.pop(gid, None)
            if self.cur_game and self.cur_game.game_id == gid:
                self.cur_game = None
            return

        g = self.cur_game
        if g is None:
            return
        gs = self._game_state(ss)
        is_full = bool(e.get("includesFullState") and gs)
        if is_full:
            self._absorb_full_game(gs)

        # ---- round lifecycle ----------------------------------------------------
        r = g.cur
        if t == "game-started-round":
            n = _round_number(target)
            if n is None:
                return
            r = g.cur = g.rounds[n] = _Round(n, at)  # a restarted round overwrites its number
            if gs:
                r.sides = {str(tm.get("id")): tm.get("side") for tm in gs.get("teams") or [] if tm.get("side")}
            return
        if t == "game-!started-round":
            if r is not None:
                g.rounds.pop(r.number, None)
            g.cur = None
            return
        if r is None:
            return
        if t == "round-started-freezetime" and is_full:
            r.start_inv = {str(p.get("id")): _tracked_in((p.get("inventory") or {}).get("items"))
                           for _, p in self._players(gs)}
            if not r.sides:
                r.sides = {str(tm.get("id")): tm.get("side") for tm in gs.get("teams") or [] if tm.get("side")}
            return
        if t == "round-ended-freezetime":
            r.fe_at = at
            if is_full:
                self._freeze_end_snapshot(r, gs)
            return
        if t == "round-!ended-freezetime":
            r.fe_at = None
            r.loadouts, r.holders = [], {}
            return
        if t == "player-completed-plantBomb":
            r.plant_at = at
            if is_full:
                self._mid_round_snapshot(r, gs)
            return
        if t == "player-!completed-plantBomb":
            r.plant_at = None
            return
        if t == "game-ended-round":
            r.ended, r.ended_at = True, at
            if is_full:
                self._round_end_snapshot(r, gs, target)
            return
        if t == "game-!ended-round":
            r.ended, r.ended_at = False, None
            return

        live = r.fe_at is not None and not r.ended
        elapsed = (at - r.fe_at) if r.fe_at is not None else None

        # ---- guards ----------------------------------------------------------------
        if live and gs:
            if is_full and gs.get("paused"):
                r.paused = True
                self.qc["paused_full_states_in_live_round"] += 1
            clk = gs.get("clock") or {}
            cs = clk.get("currentSeconds")
            if isinstance(cs, (int, float)) and cs > 0 and t != "game-set-gameClock":
                exp = (PLANT_CLOCK_START - (at - r.plant_at)) if r.plant_at else (ROUND_CLOCK_START - elapsed)
                self.qc["clock_checks"] += 1
                if abs(exp - cs) > CLOCK_TOLERANCE_S:
                    self.qc["clock_mismatches"] += 1

        if not t.startswith("player-") or t.startswith("player-!"):
            return
        if t not in ("player-killed-player", "player-damaged-player", "player-used-ability"):
            return
        if not live:
            if self._touches_tracked(t, actor, target, r):
                key = "tracked_events_post_round_dropped" if r.ended else "tracked_events_buy_phase_dropped"
                self.qc[key] += 1
            return
        self._live_player_event(t, actor, target, r, g, elapsed, at)

    # ------------------------------------------------------------------ snapshots
    def _freeze_end_snapshot(self, r: _Round, gs: dict) -> None:
        g = self.cur_game
        r.loadouts, r.holders = [], {}
        if not r.sides:
            r.sides = {str(tm.get("id")): tm.get("side") for tm in gs.get("teams") or [] if tm.get("side")}
        fe_inv: dict[str, str | None] = {}
        team_players: dict[str, list[str]] = {}
        for team, p in self._players(gs):
            pid, tid = str(p.get("id")), str(team.get("id"))
            fe_inv[pid] = _tracked_in((p.get("inventory") or {}).get("items"))
            team_players.setdefault(tid, []).append(pid)
            side = team.get("side")
            rec = position_record(p.get("position"), g.bounds)
            if usable(rec) and side in g.spawn_samples:
                g.spawn_samples[side].append((rec["x"], rec["y"]))
        for team, p in self._players(gs):
            pid, tid = str(p.get("id")), str(team.get("id"))
            w = fe_inv.get(pid)
            if not w:
                continue
            side = team.get("side")
            acq = self._infer_acquisition(pid, tid, w, side, r, fe_inv, team_players.get(tid, []))
            r.loadouts.append({
                "player_id": pid, "team_id": tid, "side": side, "agent": g.agents.get(pid),
                "weapon": w, "acquisition": acq, "pos": self._pos(p.get("position")),
            })
            r.holders[pid] = w

    def _infer_acquisition(self, pid: str, tid: str, w: str, side: str | None, r: _Round,
                           fe_inv: dict[str, str | None], teammates: list[str]) -> str:
        """Classify how a freeze-end Operator/Odin was obtained.

        * ``saved``: the same player was alive at the previous ``game-ended-round``
          with this weapon, on the same side, and had held it at the previous
          freeze end (a carried-over / saved weapon).
        * ``carried_pickup``: alive at the previous round end with the weapon on
          the same side, but did not hold it at the previous freeze end (picked
          up mid-round, then survived).
        * ``teammate_drop``: not carried by this player, but a teammate held it
          at freeze start and no longer holds it at freeze end (a saved weapon
          handed over in the buy phase).
        * ``bought``: everything else. Teammate-bought drops are
          indistinguishable from own purchases (no purchase events exist).
        """
        g = self.cur_game
        prev = g.prev_end.get(pid)
        if prev and prev["alive"] and prev["weapon"] == w and prev["side"] == side:
            return "saved" if g.prev_holders.get(pid) == w else "carried_pickup"
        if r.start_inv.get(pid) != w:
            for q in teammates:
                if q != pid and r.start_inv.get(q) == w and fe_inv.get(q) != w:
                    return "teammate_drop"
        return "bought"

    def _mid_round_snapshot(self, r: _Round, gs: dict) -> None:
        """Plant full state: detect players who picked up an Operator/Odin mid-round."""
        for team, p in self._players(gs):
            pid = str(p.get("id"))
            w = _tracked_in((p.get("inventory") or {}).get("items"))
            if w and p.get("alive", True) and pid not in r.holders and pid not in r.dead:
                r.holders[pid] = w

    def _round_end_snapshot(self, r: _Round, gs: dict, target: dict) -> None:
        g = self.cur_game
        rid = target.get("id")
        for seg in gs.get("segments") or []:
            if seg.get("id") == rid:
                for tm in seg.get("teams") or []:
                    if tm.get("won"):
                        r.winner = str(tm.get("id"))
                        r.win_type = tm.get("winType") or None
        g.prev_end = {}
        for team, p in self._players(gs):
            g.prev_end[str(p.get("id"))] = {
                "alive": bool(p.get("alive")),
                "weapon": _tracked_in((p.get("inventory") or {}).get("items")),
                "side": team.get("side"),
            }
        g.prev_holders = {ld["player_id"]: ld["weapon"] for ld in r.loadouts}

    # ------------------------------------------------------------------ live events
    @staticmethod
    def _kill_weapon(actor: dict) -> str | None:
        wk = _round_delta(actor).get("weaponKills") or {}
        return next(iter(wk), None) if isinstance(wk, dict) else None

    @staticmethod
    def _damage_weapons(actor: dict) -> list[str]:
        out = []
        for src in _round_delta(actor).get("damageDealtSources") or []:
            name = ((src or {}).get("source") or {}).get("name")
            if name:
                out.append(str(name))
        return out

    def _touches_tracked(self, t: str, actor: dict, target: dict, r: _Round) -> bool:
        if t == "player-killed-player":
            return self._kill_weapon(actor) in TRACKED_WEAPONS
        if t == "player-damaged-player":
            return any(w in TRACKED_WEAPONS for w in self._damage_weapons(actor))
        return False

    def _base_event(self, kind: str, weapon: str, pid: str, r: _Round, g: _Game, elapsed: float,
                    at: float, raw_pos: dict | None) -> dict:
        tid = g.team_of.get(pid)
        return {
            "kind": kind, "weapon": weapon, "elapsed": round(elapsed, 3), "window": time_window(elapsed),
            "post_plant": r.plant_at is not None and at >= r.plant_at,
            "player_id": pid, "team_id": tid, "side": r.sides.get(tid) if tid else None,
            "agent": g.agents.get(pid), "pos": self._pos(raw_pos),
        }

    def _note_contact(self, r: _Round, pid: str, elapsed: float, raw: dict | None) -> None:
        if pid in r.holders and pid not in r.contacts and raw:
            r.contacts[pid] = (elapsed, raw)

    def _note_position(self, r: _Round, pid: str, elapsed: float, raw: dict | None) -> None:
        if pid in r.holders and pid not in r.first_pos and raw:
            r.first_pos[pid] = (elapsed, raw)

    def _live_player_event(self, t: str, actor: dict, target: dict, r: _Round, g: _Game,
                           elapsed: float, at: float) -> None:
        a_id = str(actor.get("id")) if actor.get("type") == "player" else None
        t_id = str(target.get("id")) if target.get("type") == "player" else None
        a_pos, t_pos = _role_pos(actor), _role_pos(target)
        for pid, team in ((a_id, (actor.get("state") or {}).get("teamId")),
                          (t_id, (target.get("state") or {}).get("teamId"))):
            if pid and team and pid not in g.team_of:
                g.team_of[pid] = str(team)

        if t == "player-used-ability":
            if a_id:
                self._note_position(r, a_id, elapsed, a_pos)
            if a_id in r.holders and a_id not in r.dead:
                ev = self._base_event("ability", r.holders[a_id], a_id, r, g, elapsed, at, a_pos)
                ev["ability"] = target.get("id")
                r.events.append(ev)
            return

        # kills and damage: combat contact for both sides
        for pid, raw in ((a_id, a_pos), (t_id, t_pos)):
            if pid:
                self._note_position(r, pid, elapsed, raw)
                self._note_contact(r, pid, elapsed, raw)

        if t == "player-killed-player":
            w = self._kill_weapon(actor)
            if a_id and w in TRACKED_WEAPONS:
                r.holders.setdefault(a_id, w)  # a mid-round pickup reveals itself on use
                ev = self._base_event("kill", w, a_id, r, g, elapsed, at, a_pos)
                ev.update(self._target_fields(t_id, t_pos, g))
                r.events.append(ev)
            if t_id and t_id in r.holders and t_id not in r.dead:
                ev = self._base_event("holder_death", r.holders[t_id], t_id, r, g, elapsed, at, t_pos)
                ev["killer_id"], ev["killer_weapon"] = a_id, w
                ev["killer_pos"] = self._pos(a_pos)
                r.events.append(ev)
            if t_id:
                r.dead.add(t_id)
                r.holders.pop(t_id, None)
        elif t == "player-damaged-player":
            for w in self._damage_weapons(actor):
                if a_id and w in TRACKED_WEAPONS:
                    r.holders.setdefault(a_id, w)
                    ev = self._base_event("damage", w, a_id, r, g, elapsed, at, a_pos)
                    ev.update(self._target_fields(t_id, t_pos, g))
                    r.events.append(ev)
                    break

    def _target_fields(self, t_id: str | None, t_pos: dict | None, g: _Game) -> dict:
        return {"target_player_id": t_id, "target_team_id": g.team_of.get(t_id) if t_id else None,
                "target_agent": g.agents.get(t_id) if t_id else None, "target_pos": self._pos(t_pos)}

    # ------------------------------------------------------------------ output
    @staticmethod
    def _spawn(samples: list[tuple[float, float]]) -> tuple[float, float] | None:
        if len(samples) < SPAWN_MIN_SAMPLES:
            return None
        return (statistics.median(x for x, _ in samples), statistics.median(y for _, y in samples))

    def _setups(self, r: _Round, g: _Game, spawns: dict[str, tuple[float, float] | None]) -> list[dict]:
        out = []
        for ld in r.loadouts:
            pid = ld["player_id"]
            basis, elapsed, raw = None, None, None
            if pid in r.contacts:
                basis, (elapsed, raw) = "first_contact", r.contacts[pid]
            elif pid in r.first_pos:
                basis, (elapsed, raw) = "first_position", r.first_pos[pid]
            pos = position_record(raw, g.bounds) if raw else {"status": "missing"}
            ratio = None
            d_spawn, a_spawn = spawns.get("defender"), spawns.get("attacker")
            if usable(pos) and d_spawn and a_spawn:
                ratio = forward_ratio(pos, d_spawn, a_spawn)
            contact_elapsed = r.contacts[pid][0] if pid in r.contacts else None
            if ld["side"] == "defender":
                label = classify_setup(ratio, contact_elapsed) if usable(pos) else UNCLASSIFIED
            else:
                label = None  # aggression profile is defined for Defense only
            out.append({
                "player_id": pid, "team_id": ld["team_id"], "side": ld["side"], "agent": ld["agent"],
                "weapon": ld["weapon"], "basis": basis,
                "elapsed": round(elapsed, 3) if elapsed is not None else None,
                "window": time_window(elapsed), "contact_elapsed": round(contact_elapsed, 3)
                if contact_elapsed is not None else None,
                "pos": pos, "forward_ratio": round(ratio, 4) if ratio is not None else None,
                "classification": label,
            })
        return out

    def summary(self) -> dict:
        games_out = []
        for gid, g in self.games.items():
            if self.valid_game_ids is not None and gid not in self.valid_game_ids:
                continue
            spawns = {side: self._spawn(s) for side, s in g.spawn_samples.items()}
            rounds_out = []
            for n in sorted(g.rounds):
                r = g.rounds[n]
                if r.fe_at is None or not r.ended:
                    continue  # never went live, or was never closed
                rounds_out.append({
                    "round": n, "sides": r.sides, "winner_team_id": r.winner, "win_type": r.win_type,
                    "live_s": round(r.ended_at - r.fe_at, 3) if r.ended_at else None,
                    "plant_s": round(r.plant_at - r.fe_at, 3) if r.plant_at else None,
                    "paused": r.paused,
                    "loadouts": r.loadouts,
                    "events": r.events,
                    "setups": self._setups(r, g, spawns),
                })
            games_out.append({
                "game_id": gid, "session": g.session, "map": g.map, "bounds": g.bounds,
                "team_names": g.team_names, "players": {pid: {"name": g.names.get(pid), "team_id": g.team_of.get(pid),
                                                              "agent": g.agents.get(pid)} for pid in g.names},
                "spawns": {k: list(v) if v else None for k, v in spawns.items()},
                "rounds": rounds_out,
            })
        return {
            "parser_version": PARSER_VERSION, "series_id": self.series_id,
            "rolled_back_game_ids": self.rolled_back, "games": games_out, "qc": self.qc,
        }


# ==============================================================================
# public API + cache
# ==============================================================================

def parse_feed(path: Path, series_id: str, valid_game_ids: set[str] | None = None) -> dict:
    p = SeriesParser(series_id, valid_game_ids)
    for env in iter_envelopes(path):
        p.feed(env)
    return p.summary()


def cache_path(series_id: str, cache_dir: Path = CACHE_DIR) -> Path:
    return cache_dir / f"series_{series_id}.json"


def load_or_parse(series_id: str, feed_path: Path, valid_game_ids: set[str] | None = None,
                  cache_dir: Path = CACHE_DIR, force: bool = False) -> dict:
    """Return the per-series summary, from ``.data_cache/`` when it is current."""
    cp = cache_path(series_id, cache_dir)
    want = sorted(valid_game_ids) if valid_game_ids is not None else None
    if not force and cp.is_file():
        try:
            cached = json.loads(cp.read_text(encoding="utf-8"))
            if cached.get("parser_version") == PARSER_VERSION and cached.get("valid_game_ids") == want:
                return cached
        except (OSError, json.JSONDecodeError):
            pass
    summary = parse_feed(feed_path, series_id, valid_game_ids)
    summary["valid_game_ids"] = want
    cache_dir.mkdir(parents=True, exist_ok=True)
    tmp = cp.with_suffix(f".tmp{os.getpid()}")
    tmp.write_text(json.dumps(summary, separators=(",", ":")), encoding="utf-8")
    tmp.replace(cp)
    return summary


def _worker(args: tuple[str, str, list[str] | None, str]) -> dict:
    sid, path, gids, cdir = args
    return load_or_parse(sid, Path(path), set(gids) if gids is not None else None, Path(cdir))


def load_many(jobs: list[tuple[str, Path, set[str] | None]], cache_dir: Path = CACHE_DIR,
              max_workers: int | None = None) -> dict[str, dict]:
    """Parse several series, in parallel processes for the ones not yet cached."""
    out: dict[str, dict] = {}
    todo = []
    for sid, path, gids in jobs:
        cp = cache_path(sid, cache_dir)
        if cp.is_file():
            try:
                cached = json.loads(cp.read_text(encoding="utf-8"))
                if (cached.get("parser_version") == PARSER_VERSION
                        and cached.get("valid_game_ids") == (sorted(gids) if gids is not None else None)):
                    out[sid] = cached
                    continue
            except (OSError, json.JSONDecodeError):
                pass
        todo.append((sid, str(path), sorted(gids) if gids is not None else None, str(cache_dir)))
    if len(todo) == 1:
        out[todo[0][0]] = _worker(todo[0])
    elif todo:
        workers = max_workers or min(len(todo), os.cpu_count() or 2, 8)
        with ProcessPoolExecutor(max_workers=workers) as ex:
            for args, res in zip(todo, ex.map(_worker, todo)):
                out[args[0]] = res
    return out
