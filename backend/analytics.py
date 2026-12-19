"""Operator / Odin tendency aggregation and deterministic anti-strat insights.

Input: cached per-series summaries from ``backend.parser``. Output: one
JSON-ready profile with sample sizes, economy and possession, time windows,
heatmaps and hotspots, and rule-based recommendations. Every number in an
insight is traceable to the evidence block that comes with it. Nothing here is
generated text from a model: insights are fixed templates filled with counts.
"""

from __future__ import annotations

from collections import Counter, defaultdict
from dataclasses import dataclass, asdict
from statistics import mean
from typing import Iterable

from . import minimap as MM
from . import parser as P
from .meta_index import CLOUD9_TEAM_IDS, MetaIndex

HEATMAP_GRID = 16      # heatmap cells per axis (normalised 0..1 space)
ZONE_GRID = 10         # hotspot base cells per axis; a hotspot spans a 3x3 neighbourhood
TOP_HOTSPOTS = 5
HOTSPOT_MIN_SHARE = 25.0  # % of map Operator/Odin rounds before a zone becomes an insight
SIDE_TEXT = {"defender": "defense", "attacker": "attack"}
HOLDER_POINT_KINDS = ("setup", "kill", "damage", "ability")

SIDE_ALIASES = {"all": None, "both": None, "attack": "attacker", "attacker": "attacker",
                "defense": "defender", "defence": "defender", "defender": "defender"}


@dataclass
class ProfileQuery:
    team_id: str
    map_name: str | None = None
    player_id: str | None = None
    agent: str | None = None
    side: str = "all"              # all | attack | defense
    weapon: str = "both"           # operator | odin | both
    patch: str | None = None
    time_window: str = "all"       # all | 0-20s | 20-40s | 40s+
    max_series: int = 10
    self_scout: bool = False

    @property
    def side_key(self) -> str | None:
        return SIDE_ALIASES.get((self.side or "all").lower())

    @property
    def weapons(self) -> tuple[str, ...]:
        w = (self.weapon or "both").lower()
        return P.TRACKED_WEAPONS if w == "both" else (w,)

    @property
    def is_self_scout(self) -> bool:
        return self.self_scout or self.team_id in CLOUD9_TEAM_IDS


# ==============================================================================
# small helpers
# ==============================================================================

def frac(n: int, d: int, label: str = "") -> dict:
    return {"n": n, "d": d, "pct": round(100.0 * n / d, 1) if d else 0.0,
            "text": f"{n}/{d}{(' ' + label) if label else ''}"}


def _poss(name: str) -> str:
    """English possessive: "Cloud9's", "100 Thieves'"."""
    return f"{name}'" if name.endswith("s") else f"{name}'s"


def confidence(d: int) -> str:
    return "high" if d >= 15 else "medium" if d >= 6 else "low"


def zone_label(i: int, j: int, grid: int = ZONE_GRID) -> str:
    """Grid label like "C7": column letter = x cell, row number = y cell (1-based)."""
    return f"{chr(ord('A') + i)}{j + 1}"


def _cell(v: float, grid: int) -> int:
    return min(grid - 1, max(0, int(v * grid)))


def _spatial_sector(x: float, y: float) -> str:
    horizontal = "West" if x < 1 / 3 else "East" if x >= 2 / 3 else None
    vertical = "South" if y < 1 / 3 else "North" if y >= 2 / 3 else None
    return f"{vertical}-{horizontal}" if vertical and horizontal else vertical or horizontal or "Center"


# ==============================================================================
# selection
# ==============================================================================

def select_series(idx: MetaIndex, q: ProfileQuery) -> list[tuple[str, list[str]]]:
    return idx.find_series(team_id=q.team_id, map_name=q.map_name, patch=q.patch,
                           player_id=q.player_id, agent=q.agent, limit=max(1, q.max_series))


def load_summaries(idx: MetaIndex, selected: list[tuple[str, list[str]]]) -> dict[str, dict]:
    jobs = [(sid, idx.feed_path(sid), idx.valid_game_ids(sid)) for sid, _ in selected]
    return P.load_many(jobs)


# ==============================================================================
# aggregation
# ==============================================================================

class _Acc:
    """Collects filtered rounds for the profiled team."""

    def __init__(self, idx: MetaIndex, q: ProfileQuery):
        self.idx, self.q = idx, q
        self.series_ids: list[str] = []
        self.games: list[dict] = []
        self.rounds = Counter()                 # side -> team rounds in scope
        self.op_rounds = Counter()              # side -> rounds with >=1 matching freeze-end holder
        self.op_round_wins = Counter()
        self.non_op_round_wins = Counter()
        self.usage_rounds = Counter()           # side -> rounds with >=1 matching op kill/damage
        self.pickup_only_rounds = Counter()
        self.loadouts: list[dict] = []
        self.events: list[dict] = []
        self.setups: list[dict] = []
        self.timeline: list[dict] = []
        self.bounds: dict[str, dict] = {}
        self.qc = Counter()
        self.positions_qc: dict[str, Counter] = defaultdict(Counter)
        self.rolled_back: list[dict] = []

    # filters ---------------------------------------------------------------------
    def _who_ok(self, rec: dict) -> bool:
        q = self.q
        if rec.get("team_id") != q.team_id or rec.get("weapon") not in q.weapons:
            return False
        if q.player_id and rec.get("player_id") != q.player_id:
            return False
        if q.agent and (rec.get("agent") or "").lower() != q.agent.lower():
            return False
        return True

    def add_series(self, sid: str, summary: dict, game_ids: Iterable[str]) -> None:
        q = self.q
        wanted = set(game_ids)
        self.series_ids.append(sid)
        for gid in summary.get("rolled_back_game_ids") or []:
            self.rolled_back.append({"series_id": sid, "game_id": gid})
        for k in ("clock_checks", "clock_mismatches", "paused_full_states_in_live_round",
                  "tracked_events_buy_phase_dropped", "tracked_events_post_round_dropped"):
            self.qc[k] += (summary.get("qc") or {}).get(k, 0)
        meta_series = self.idx.series.get(sid)
        game_meta = {g.game_id: g for g in (meta_series.games if meta_series else [])}
        for g in summary.get("games") or []:
            gid = g["game_id"]
            if gid not in wanted:
                continue
            gm = game_meta.get(gid)
            mp = g.get("map") or (gm.map if gm else "?")
            if q.map_name and mp != q.map_name.lower():
                continue
            if g.get("bounds"):
                self.bounds.setdefault(mp, g["bounds"])
            for m, st in ((summary.get("qc") or {}).get("positions") or {}).items():
                if m == mp:
                    self.positions_qc[m].update(st)
            opp = next((t for t in (gm.team_ids if gm else g["team_names"].keys()) if t != q.team_id), None)
            self.games.append({
                "series_id": sid, "game_id": gid, "map": mp, "patch": gm.patch if gm else None,
                "game_number": gm.game_number if gm else None, "started_at": gm.started_at if gm else None,
                "opponent_id": opp, "opponent": self.idx.team_name(opp) if opp else None,
                "score": ({"team": gm.team_scores[gm.team_ids.index(q.team_id)],
                           "opponent": gm.team_scores[1 - gm.team_ids.index(q.team_id)]}
                          if gm and q.team_id in gm.team_ids else None),
            })
            players = g.get("players") or {}
            for r in g.get("rounds") or []:
                side = (r.get("sides") or {}).get(q.team_id)
                if side is None or (q.side_key and side != q.side_key):
                    continue
                self._add_round(sid, gid, mp, gm, r, side, players)

    def _add_round(self, sid: str, gid: str, mp: str, gm, r: dict, side: str, players: dict) -> None:
        q = self.q
        ref = {"series_id": sid, "game_id": gid, "map": mp, "round": r["round"], "side": side,
               "patch": gm.patch if gm else None, "started_at": gm.started_at if gm else None,
               "game_number": gm.game_number if gm else None}
        rkey = (sid, gid, r["round"])
        won = r.get("winner_team_id") == q.team_id
        self.rounds[side] += 1

        lds = [dict(ld, **ref) for ld in r.get("loadouts") or [] if self._who_ok(ld)]
        evs = [dict(e, **ref) for e in r.get("events") or [] if self._who_ok(e)]
        sts = [dict(s, **ref) for s in r.get("setups") or [] if self._who_ok(s)]
        for rec in lds + evs + sts:
            rec["player_name"] = (players.get(rec["player_id"]) or {}).get("name") \
                or self.idx.player_name(rec["player_id"])
            rec["round_key"] = rkey
        if lds:
            self.op_rounds[side] += 1
            if won:
                self.op_round_wins[side] += 1
            primary = self._primary(lds, evs)
            self.timeline.append({**ref, "player_id": primary["player_id"], "player_name": primary["player_name"],
                                  "agent": primary.get("agent"), "weapon": primary["weapon"],
                                  "acquisition": primary["acquisition"], "holders": len(lds),
                                  "won": won, "op_kills": sum(1 for e in evs if e["kind"] == "kill")})
        elif won:
            self.non_op_round_wins[side] += 1
        if any(e["kind"] in ("kill", "damage") for e in evs):
            self.usage_rounds[side] += 1
            if not lds:
                self.pickup_only_rounds[side] += 1
        self.loadouts += lds
        self.events += evs
        self.setups += sts

    @staticmethod
    def _primary(lds: list[dict], evs: list[dict]) -> dict:
        """Primary carrier: most Operator/Odin kills+damage this round, Operator before Odin, then id."""
        use = Counter(e["player_id"] for e in evs if e["kind"] in ("kill", "damage"))
        return sorted(lds, key=lambda ld: (-use[ld["player_id"]], P.TRACKED_WEAPONS.index(ld["weapon"]),
                                           ld["player_id"]))[0]


# ==============================================================================
# sections
# ==============================================================================

def _sample(acc: _Acc) -> dict:
    tr, op = sum(acc.rounds.values()), sum(acc.op_rounds.values())
    d, a = acc.rounds.get("defender", 0), acc.rounds.get("attacker", 0)
    od, oa = acc.op_rounds.get("defender", 0), acc.op_rounds.get("attacker", 0)
    return {
        "total_series": len(acc.series_ids), "total_games": len(acc.games), "total_rounds": tr,
        "op_rounds": op, "defense_rounds": d, "attack_rounds": a,
        "defense_op_rounds": od, "attack_op_rounds": oa,
        "op_round_rate": frac(op, tr, "rounds"),
        "defense_op_rate": frac(od, d, "defense rounds"),
        "attack_op_rate": frac(oa, a, "attack rounds"),
        "usage_rounds": frac(sum(acc.usage_rounds.values()), tr, "rounds with an Operator/Odin kill or damage"),
        "pickup_only_rounds": sum(acc.pickup_only_rounds.values()),
        "confidence": confidence(op),
    }


def _economy(acc: _Acc) -> dict:
    n_ld = len(acc.loadouts)
    acq = Counter(ld["acquisition"] for ld in acc.loadouts)
    op_total = sum(acc.op_rounds.values())
    kills = Counter(e["player_id"] for e in acc.events if e["kind"] == "kill")
    dmg = Counter(e["player_id"] for e in acc.events if e["kind"] == "damage")
    deaths = Counter(e["player_id"] for e in acc.events if e["kind"] == "holder_death")

    by_player: dict[str, dict] = {}
    for ld in acc.loadouts:
        p = by_player.setdefault(ld["player_id"], {"player_id": ld["player_id"], "name": ld["player_name"],
                                                   "rounds": 0, "weapons": Counter(), "agents": Counter(),
                                                   "acquisition": Counter()})
        p["rounds"] += 1
        p["weapons"][ld["weapon"]] += 1
        p["agents"][ld.get("agent") or "?"] += 1
        p["acquisition"][ld["acquisition"]] += 1
    carriers = []
    for pid, p in by_player.items():
        carriers.append({
            "player_id": pid, "name": p["name"], "rounds": p["rounds"],
            "share": frac(p["rounds"], n_ld, "Operator/Odin loadouts"),
            "weapons": dict(p["weapons"]), "agents": dict(p["agents"]), "acquisition": dict(p["acquisition"]),
            "op_kills": kills[pid], "op_damage_events": dmg[pid], "holder_deaths": deaths[pid],
        })
    carriers.sort(key=lambda c: (-c["rounds"], c["player_id"]))

    by_agent = Counter(ld.get("agent") or "?" for ld in acc.loadouts)
    agents = [{"agent": a, "rounds": n, "share": frac(n, n_ld, "Operator/Odin loadouts")}
              for a, n in by_agent.most_common()]

    # possession timeline (chronological) with shift detection
    tl = sorted(acc.timeline, key=lambda t: (t["started_at"] or "", t["game_number"] or 0, t["round"]))
    timeline, shifts = [], []
    prev = None
    for t in tl:
        row = dict(t)
        kinds = [] if prev is None else \
            [k for k, f in (("player", "player_id"), ("agent", "agent")) if row[f] != prev[f]]
        row["shift"] = "+".join(kinds) if kinds else None
        if kinds:
            shifts.append({"from": {k: prev[k] for k in ("player_id", "player_name", "agent")},
                           "to": {k: row[k] for k in ("player_id", "player_name", "agent")},
                           "type": row["shift"], "at": {k: row[k] for k in ("series_id", "game_id", "map", "round")},
                           "cross_game": prev["game_id"] != row["game_id"]})
        timeline.append(row)
        prev = row

    op_wins = sum(acc.op_round_wins.values())
    non_op_rounds = sum(acc.rounds.values()) - op_total
    return {
        "possession_rate": frac(op_total, sum(acc.rounds.values()), "rounds"),
        "loadouts": n_ld,
        "acquisition": {k: frac(acq.get(k, 0), n_ld, "loadouts") for k in
                        ("bought", "saved", "teammate_drop", "carried_pickup")},
        "saved_vs_bought": {"saved_or_carried": frac(acq["saved"] + acq["carried_pickup"] + acq["teammate_drop"],
                                                     n_ld, "loadouts"),
                            "bought": frac(acq["bought"], n_ld, "loadouts")},
        "weapon_split": {w: frac(sum(1 for ld in acc.loadouts if ld["weapon"] == w), n_ld, "loadouts")
                         for w in P.TRACKED_WEAPONS},
        "carriers_by_player": carriers,
        "carriers_by_agent": agents,
        "round_win_rate_with_op": frac(op_wins, op_total, "Operator/Odin rounds won"),
        "round_win_rate_without_op": frac(sum(acc.non_op_round_wins.values()), non_op_rounds, "other rounds won"),
        "possession_timeline": timeline,
        "possession_shifts": {"count": len(shifts), "of": max(0, len(timeline) - 1), "shifts": shifts},
    }


def _point(rec: dict, pos_key: str, kind: str) -> dict | None:
    """One plotted position. ``nx/ny`` = 0..1 inside GRID map.bounds (clamped for soft
    outliers); ``x/y`` = raw game-world cm; ``u/v`` = official minimap image space
    (see backend/minimap.py), or None when the map has no registered minimap."""
    pos = rec.get(pos_key) or {}
    if not P.usable(pos):
        return None
    mm = MM.meta(rec.get("map"))
    u, v = MM.to_uv(mm, pos["x"], pos["y"]) if mm else (None, None)
    return {"nx": pos["nx"], "ny": pos["ny"], "x": pos["x"], "y": pos["y"],
            "u": None if u is None else round(u, 4), "v": None if v is None else round(v, 4), "kind": kind,
            "map": rec["map"], "window": rec.get("window"), "weapon": rec.get("weapon"),
            "player_id": rec.get("player_id"), "player_name": rec.get("player_name"),
            "agent": rec.get("agent"), "side": rec.get("side"), "round": rec["round"],
            "series_id": rec["series_id"], "game_id": rec["game_id"], "elapsed": rec.get("elapsed"),
            "classification": rec.get("classification"), "clamped": pos.get("clamped", False),
            "round_key": rec["round_key"]}


def _holder_points(acc: _Acc, window: str | None) -> list[dict]:
    pts = []
    for s in acc.setups:
        p = _point(s, "pos", "setup")
        if p and (window is None or s.get("window") == window):
            pts.append(p)
    for e in acc.events:
        if e["kind"] in ("kill", "damage", "ability") and (window is None or e.get("window") == window):
            p = _point(e, "pos", e["kind"])
            if p:
                pts.append(p)
    return pts


def _time_windows(acc: _Acc) -> dict:
    out = {}
    def_setups = [s for s in acc.setups if s["side"] == "defender" and s.get("classification")]
    for w in P.WINDOWS:
        evs = [e for e in acc.events if e.get("window") == w]
        kinds = Counter(e["kind"] for e in evs)
        rounds_engaged = {e["round_key"] for e in evs if e["kind"] in ("kill", "damage")}
        ws = [s for s in def_setups if s.get("window") == w]
        cls = Counter(s["classification"] for s in ws)
        pts = [p for p in _holder_points(acc, w)]
        out[w] = {
            "op_kills": kinds["kill"], "op_damage_events": kinds["damage"],
            "holder_ability_casts": kinds["ability"], "holder_deaths": kinds["holder_death"],
            "rounds_with_engagement": frac(len(rounds_engaged), sum(acc.op_rounds.values()) or 0,
                                           "Operator/Odin rounds"),
            "defense_setups": {"aggressive": cls[P.AGGRESSIVE], "passive": cls[P.PASSIVE],
                               "unclassified": cls[P.UNCLASSIFIED]},
            "points": [{k: v for k, v in p.items() if k != "round_key"} for p in pts],
        }
    total_kills = sum(out[w]["op_kills"] for w in P.WINDOWS)
    total_eng = sum(out[w]["op_kills"] + out[w]["op_damage_events"] for w in P.WINDOWS)
    for w in P.WINDOWS:
        out[w]["kill_share"] = frac(out[w]["op_kills"], total_kills, "Operator/Odin kills")
        out[w]["engagement_share"] = frac(out[w]["op_kills"] + out[w]["op_damage_events"], total_eng,
                                          "Operator/Odin kills+damage")
    return out


def _aggression(acc: _Acc) -> dict:
    ds = [s for s in acc.setups if s["side"] == "defender"]
    cls = Counter(s["classification"] for s in ds)
    classified = cls[P.AGGRESSIVE] + cls[P.PASSIVE]
    ratios = [s["forward_ratio"] for s in ds if s.get("forward_ratio") is not None]
    early = [s for s in ds if s.get("contact_elapsed") is not None and s["contact_elapsed"] < P.EARLY_CONTACT_S]
    per_player = defaultdict(Counter)
    for s in ds:
        per_player[(s["player_id"], s["player_name"])][s["classification"]] += 1
    return {
        "defense_setups": len(ds),
        "aggressive": frac(cls[P.AGGRESSIVE], classified, "classified defense setups"),
        "passive": frac(cls[P.PASSIVE], classified, "classified defense setups"),
        "unclassified": cls[P.UNCLASSIFIED],
        "early_contact": frac(len(early), len(ds), "defense setups with first contact in 0-20s"),
        "mean_forward_ratio": round(mean(ratios), 3) if ratios else None,
        "by_player": [{"player_id": pid, "name": name, "aggressive": c[P.AGGRESSIVE], "passive": c[P.PASSIVE],
                       "unclassified": c[P.UNCLASSIFIED]} for (pid, name), c in sorted(per_player.items())],
        "heuristic": {
            "forward_ratio": "d(anchor, defender spawn) / (d(anchor, defender spawn) + d(anchor, attacker spawn)); "
                             "spawns = per-game median of player positions at round-ended-freezetime",
            "anchor": "holder position at first combat contact (kill/damage dealt or received), "
                      "else first positional live-round event",
            "aggressive_if": f"forward_ratio >= {P.AGGRESSIVE_RATIO} or (first contact < {P.EARLY_CONTACT_S:.0f}s "
                             f"and forward_ratio >= {P.EARLY_CONTACT_RATIO})",
            "otherwise": P.PASSIVE,
        },
    }


def _heatmap(points: list[dict], grid: int = HEATMAP_GRID) -> list[list[int]]:
    cells = [[0] * grid for _ in range(grid)]
    for p in points:
        cells[_cell(p["ny"], grid)][_cell(p["nx"], grid)] += 1
    return cells  # cells[row=y][col=x]


def _hotspots(points: list[dict], denom_rounds: int, k: int = TOP_HOTSPOTS,
              map_name: str | None = None) -> list[dict]:
    """Greedy, deterministic clustering on a ZONE_GRID lattice.

    Each base cell scores the number of DISTINCT rounds with a holder point in
    its 3x3 neighbourhood. The best cell (ties: most points, then lowest cell
    index) becomes a hotspot and its points are removed; repeat ``k`` times.

    Frame: when ``map_name`` has an official minimap, the lattice is laid over
    the minimap image (``frame = "minimap"``: column letter = u cell left → right,
    row number = v cell top → bottom), so the zone label matches the grid drawn
    on the map, and summit-style tight GRID bounds can't pile points on an edge.
    Otherwise the lattice spans GRID map.bounds (``frame = "bounds"``: column = x,
    row 1 = South), the legacy behaviour.
    """
    mm = MM.meta(map_name)
    if mm:
        coord = lambda p: MM.to_uv(mm, p["x"], p["y"])          # noqa: E731
    else:
        coord = lambda p: (p["nx"], p["ny"])                    # noqa: E731
    remaining = list(points)
    out = []
    for _ in range(k):
        if not remaining:
            break
        by_cell = defaultdict(list)
        for p in remaining:
            a, b = coord(p)
            by_cell[(_cell(a, ZONE_GRID), _cell(b, ZONE_GRID))].append(p)
        best = None
        for i in range(ZONE_GRID):
            for j in range(ZONE_GRID):
                members = [p for di in (-1, 0, 1) for dj in (-1, 0, 1) for p in by_cell.get((i + di, j + dj), [])]
                if not members:
                    continue
                score = (len({p["round_key"] for p in members}), len(members), -i, -j)
                if best is None or score > best[0]:
                    best = (score, i, j, members)
        (n_rounds, n_pts, _, _), i, j, members = best
        ids = {id(p) for p in members}
        remaining = [p for p in remaining if id(p) not in ids]
        win = Counter(p["window"] for p in members if p["window"])
        cx, cy = mean(p["nx"] for p in members), mean(p["ny"] for p in members)
        wx, wy = mean(p["x"] for p in members), mean(p["y"] for p in members)
        mu, mv = MM.to_uv(mm, wx, wy) if mm else (None, None)
        fa, fb = (mu, mv) if mm else (cx, cy)
        out.append({
            "zone": zone_label(i, j),        # centre of the winning 3x3 neighbourhood (legacy id)
            "cell": zone_label(_cell(fa, ZONE_GRID), _cell(fb, ZONE_GRID)),  # lattice cell under the centroid
            "frame": "minimap" if mm else "bounds",
            "world": {"x": round(wx, 1), "y": round(wy, 1)},
            "minimap": {"u": round(mu, 4), "v": round(mv, 4)} if mm else None,
            "callout": MM.nearest_callout(mm, wx, wy) if mm else None,
            "center": {"nx": round(mean(p["nx"] for p in members), 4), "ny": round(mean(p["ny"] for p in members), 4),
                       "x": round(mean(p["x"] for p in members), 1), "y": round(mean(p["y"] for p in members), 1)},
            "centroid": {"x": round(cx, 4), "y": round(cy, 4)},
            "sector": _spatial_sector(cx, cy),
            # 3x3 lattice neighbourhood in the hotspot's own frame (nx/ny or u/v)
            "extent": {"nx0": max(0, i - 1) / ZONE_GRID, "nx1": min(ZONE_GRID, i + 2) / ZONE_GRID,
                       "ny0": max(0, j - 1) / ZONE_GRID, "ny1": min(ZONE_GRID, j + 2) / ZONE_GRID},
            "rounds": n_rounds, "points": n_pts,
            "round_share": frac(n_rounds, denom_rounds, "Operator/Odin rounds on this map"),
            "kinds": dict(Counter(p["kind"] for p in members)),
            "windows": dict(win), "dominant_window": win.most_common(1)[0][0] if win else None,
            "players": dict(Counter(p["player_name"] for p in members)),
            "agents": dict(Counter(p["agent"] or "?" for p in members)),
            "sides": dict(Counter(p["side"] for p in members)),
            "setup_classes": dict(Counter(p["classification"] for p in members if p["kind"] == "setup")),
        })
    return out


def _maps(acc: _Acc) -> dict:
    window = None if acc.q.time_window in (None, "", "all") else acc.q.time_window
    holder = _holder_points(acc, window)
    out = {}
    op_rounds_by_map = Counter(t["map"] for t in acc.timeline)
    for mp in sorted({p["map"] for p in holder} | set(op_rounds_by_map) | set(acc.bounds)):
        pts = [p for p in holder if p["map"] == mp]
        # hotspot denominator: rounds with a freeze-end holder OR a positioned holder point
        # (mid-round pickups), so a share can never exceed 100%
        denom_keys = {ld["round_key"] for ld in acc.loadouts if ld["map"] == mp} | {p["round_key"] for p in pts}
        victims = []
        deaths = []
        for e in acc.events:
            if e["map"] != mp or (window and e.get("window") != window):
                continue
            if e["kind"] == "kill":
                v = _point(e, "target_pos", "victim")
                if v:
                    victims.append(v)
            elif e["kind"] == "holder_death":
                d = _point(e, "pos", "holder_death")
                if d:
                    deaths.append(d)
        strip = lambda ps: [{k: v for k, v in p.items() if k != "round_key"} for p in ps]
        out[mp] = {
            "bounds": acc.bounds.get(mp),
            "op_rounds": op_rounds_by_map[mp],
            "position_qc": dict(acc.positions_qc.get(mp, {})),
            "heatmap": {"grid": HEATMAP_GRID, "cells": _heatmap(pts), "orientation": "cells[y][x], y=0 at bounds.min.y"},
            "holder_points": strip(pts),
            "victim_points": strip(victims),
            "holder_death_points": strip(deaths),
            "hotspots": _hotspots(pts, len(denom_keys), map_name=mp),
        }
    return out


# ==============================================================================
# insights
# ==============================================================================

def _insights(q: ProfileQuery, team: str, sample: dict, econ: dict, windows: dict, aggr: dict,
              maps: dict) -> list[dict]:
    self_scout = q.is_self_scout
    out: list[dict] = []

    def add(key: str, title: str, finding: str, counter: str, warning: str, evidence: list[dict], d: int,
            priority: int):
        out.append({
            "id": key, "priority": priority, "confidence": confidence(d),
            "type": "Predictability Warning" if self_scout else "Anti-Strat",
            "title": title, "finding": finding,
            "recommendation": warning if self_scout else counter,
            "evidence": evidence,
        })

    op_rounds = sample["op_rounds"]
    if op_rounds == 0:
        return [{"id": "no_sample", "priority": 0, "confidence": "low",
                 "type": "Predictability Warning" if self_scout else "Anti-Strat",
                 "title": "No Operator/Odin rounds in this filter",
                 "finding": f"{team} held no {'/'.join(q.weapons)} at freeze end in "
                            f"{sample['total_rounds']} filtered rounds.",
                 "recommendation": "Widen the filters (more series, both sides, both weapons).",
                 "evidence": [sample["op_round_rate"]]}]

    # 1. Top hotspot (per map, best by rounds)
    best = None
    for mp, m in maps.items():
        for h in m["hotspots"][:1]:
            if best is None or (h["rounds"], h["round_share"]["pct"]) > (best[1]["rounds"], best[1]["round_share"]["pct"]):
                best = (mp, h)
    if best and best[1]["rounds"] >= 2 and best[1]["round_share"]["pct"] >= HOTSPOT_MIN_SHARE:
        mp, h = best
        win = h["dominant_window"] or "all windows"
        side = SIDE_TEXT.get(max(h["sides"], key=h["sides"].get), "?") if h["sides"] else "?"
        who = max(h["players"], key=h["players"].get) if h["players"] else "the holder"
        spot = h["callout"]["name"] if h.get("callout") else f"zone {h['zone']}"
        add("top_hotspot", f"{mp.title()} Operator spot: {spot}",
            f"{_poss(team)} Operator/Odin holder appears at {spot} on {mp} ({side}) in "
            f"{h['round_share']['text']} ({h['round_share']['pct']}%), mostly {who}, peak window {win}.",
            f"Pre-plan for {spot}: smoke or flash it before crossing in the {win} window, or clear it with "
            f"recon. Avoid dry-peeking that angle; trade it with two players.",
            f"Your Operator returns to {spot} on {mp} in {h['round_share']['pct']}% of rounds. "
            f"Rotate between at least two setups so opponents cannot pre-aim it in {win}.",
            [h["round_share"], {"text": f"{h['points']} logged positions", "n": h["points"], "d": h["points"],
                                "pct": 100.0}], h["round_share"]["d"], 1)

    # 2. Time-window tendency
    eng = {w: windows[w]["engagement_share"] for w in P.WINDOWS}
    dom = max(P.WINDOWS, key=lambda w: (eng[w]["n"], -P.WINDOWS.index(w)))
    total_eng = eng[dom]["d"]
    if total_eng >= 3:
        if dom == "0-20s" or eng["0-20s"]["pct"] >= 35:
            add("early_window", "Early Operator picks",
                f"{eng['0-20s']['text']} ({eng['0-20s']['pct']}%) happen in the first 20 s of the round.",
                "Expect an opening Operator pick: delay first contact, use utility to deny the opening angle, "
                "and avoid wide swings in the first 20 s.",
                "Your Operator takes most fights in 0-20 s. Opponents can bait it with early utility; "
                "mix in delayed setups.", [eng["0-20s"]], total_eng, 2)
        elif dom == "40s+":
            add("late_window", "Late-round Operator",
                f"{eng['40s+']['text']} ({eng['40s+']['pct']}%) happen after 40 s (rotations, retakes, post-plant).",
                "Their Operator matters most late: clear post-plant and retake angles with utility, and play for "
                "time instead of re-peeking the Op after the plant.",
                "Your Operator value is concentrated after 40 s. Opponents can play slow defaults and isolate it "
                "on rotation.", [eng["40s+"]], total_eng, 3)
        else:
            add("mid_window", "Mid-round Operator",
                f"{eng['20-40s']['text']} ({eng['20-40s']['pct']}%) happen 20-40 s into the round.",
                "Their Operator engages during map control: hit with flashes around 20-40 s and trade quickly.",
                "Your Operator engages 20-40 s in every time. Vary the timing.", [eng["20-40s"]], total_eng, 3)

    # 3. Aggression profile (defense)
    ag, pa = aggr["aggressive"], aggr["passive"]
    if ag["d"] >= 3:
        if ag["pct"] >= 50:
            add("aggressive_def", "Forward Operator on defense",
                f"{ag['text']} ({ag['pct']}%) are Aggressive Forward (first contact far from defender spawn "
                f"or in 0-20 s).",
                "Punish the forward Op: prepare an anti-Op default with flashes and a fast trade, and check the "
                "forward angle before taking map control.",
                "Your defensive Operator plays forward in most rounds, so attackers can pre-aim the push. "
                "Mix in deeper anchor setups.", [ag], ag["d"], 2)
        else:
            add("passive_def", "Anchoring Operator on defense",
                f"{pa['text']} ({pa['pct']}%) are Passive / Anchor setups.",
                "The Op stays deep: take map control freely, hit the site away from the Op, and use smokes to "
                "cut its sightline.",
                "Your defensive Operator anchors deep in most rounds, so attackers can take map control for free. "
                "Add an occasional forward pick.", [pa], pa["d"], 3)

    # 4. Primary carrier concentration
    carriers = econ["carriers_by_player"]
    if carriers:
        top = carriers[0]
        if top["share"]["pct"] >= 60 and top["rounds"] >= 3:
            agent = max(top["agents"], key=top["agents"].get)
            add("primary_carrier", f"{top['name']} is the Operator player",
                f"{top['name']} ({agent}) carries in {top['share']['text']} ({top['share']['pct']}%), with "
                f"{top['op_kills']} Op kills and {top['holder_deaths']} deaths while holding.",
                f"Locate {top['name']} early (recon or info utility). Removing them removes most of {_poss(team)} "
                f"Op setups.",
                f"{top['name']} carries the Operator in {top['share']['pct']}% of rounds, so it is easy to predict. "
                f"Prepare a second Op player.", [top["share"]], top["share"]["d"], 2)

    # 5. Economy: saved Op
    sv = econ["saved_vs_bought"]["saved_or_carried"]
    if sv["d"] >= 4 and sv["pct"] >= 30:
        add("op_saves", "Operator is often saved or handed over",
            f"{sv['text']} ({sv['pct']}%) were not bought that round (saved, picked up, or dropped by a teammate).",
            "When they save an Op after a lost round, expect it on the next round: do not overpeek on their eco "
            "round, and plan to take the saved Op off them.",
            "Your team often relies on saved Ops, so opponents can predict when you have one. Watch the saves.",
            [sv], sv["d"], 4)

    # 6. Possession shifts
    ps = econ["possession_shifts"]
    if ps["of"] >= 4 and ps["count"] / ps["of"] >= 0.4:
        add("flexible_role", "Operator role changes hands",
            f"Primary carrier changed {ps['count']} times in {ps['of']} consecutive Operator/Odin rounds.",
            "Don't key on one player: check the Op angle every round, whoever is on it.",
            "Op duty rotates between players, which is less predictable. Keep it.",
            [frac(ps["count"], ps["of"], "carrier changes")], ps["of"], 5)

    # 7. Op round win rate
    w_op, w_no = econ["round_win_rate_with_op"], econ["round_win_rate_without_op"]
    if w_op["d"] >= 5 and w_no["d"] >= 5 and abs(w_op["pct"] - w_no["pct"]) >= 10:
        better = w_op["pct"] > w_no["pct"]
        add("op_impact", "Operator round impact",
            f"{team} wins {w_op['pct']}% of Operator/Odin rounds ({w_op['text']}) vs {w_no['pct']}% without "
            f"({w_no['text']}).",
            ("Their Op rounds are their strongest. Force them into non-Op rounds (pressure the economy, take the "
             "Op off them early).") if better else
            "They win less with the Op. Let them buy it and play around it with utility.",
            ("Your Op rounds win more often, so opponents will try to deny the Op economy.") if better else
            "Your team wins less on Op rounds. Review whether the Op investment pays off.",
            [w_op, w_no], min(w_op["d"], w_no["d"]), 4)

    out.sort(key=lambda i: (i["priority"], i["id"]))
    return out


# ==============================================================================
# public entry
# ==============================================================================

def build_profile(idx: MetaIndex, q: ProfileQuery) -> dict:
    selected = select_series(idx, q)
    summaries = load_summaries(idx, selected)
    acc = _Acc(idx, q)
    for sid, gids in selected:
        if sid in summaries:
            acc.add_series(sid, summaries[sid], gids)

    team = idx.team_name(q.team_id)
    sample = _sample(acc)
    econ = _economy(acc)
    windows = _time_windows(acc)
    aggr = _aggression(acc)
    maps = _maps(acc)
    insights = _insights(q, team, sample, econ, windows, aggr, maps)
    selected_map = q.map_name.lower() if q.map_name else None
    map_bounds = acc.bounds.get(selected_map) if selected_map else (
        next(iter(acc.bounds.values())) if len(acc.bounds) == 1 else None)

    series_rows = []
    for sid, gids in selected:
        s = idx.series[sid]
        series_rows.append({"series_id": sid, "event": s.event, "stage": s.stage, "scheduled_start": s.scheduled_start,
                            "teams": s.teams_label,
                            "games": [g for g in acc.games if g["series_id"] == sid]})
    return {
        "query": asdict(q),
        "team": {"team_id": q.team_id, "name": team, "is_cloud9": q.team_id in CLOUD9_TEAM_IDS},
        "mode": "self_scout" if q.is_self_scout else "opponent_scout",
        "sample": sample,
        "economy": econ,
        "time_windows": windows,
        "aggression": aggr,
        "maps": maps,
        "map_bounds": map_bounds,
        "insights": insights,
        "series": series_rows,
        "qc": {**dict(acc.qc), "rolled_back_games": acc.rolled_back,
               "position_status_by_map": {m: dict(c) for m, c in acc.positions_qc.items()},
               "position_rule": f"ok inside map.bounds; soft_oob within {int(P.POSITION_SOFT_MARGIN * 100)}% of span "
                                f"(kept, clamped); beyond = invalid (excluded)"},
    }
