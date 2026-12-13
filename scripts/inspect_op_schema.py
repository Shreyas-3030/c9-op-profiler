#!/usr/bin/env python3
"""Read-only schema inspection for one Cloud9 VALORANT GRID series.

Streams ONE ``val/events_{seriesId}_grid.jsonl.zst`` file line by line (never
decompressing to disk, never printing whole envelopes) and prints concise
structural examples for the fields an Operator/Odin profiler needs:

  * map.name / map.bounds
  * round start, freeze-time end, and round clock timestamps
  * purchase / undone-purchase events and inventory fields for Operator & Odin
  * player position {x, y} availability per event type and in full-state
    snapshots, plus a check that round-elapsed time can be computed accurately

Data location: ``STL_DATA_DIR`` (default ``../stl-hackathon-2026-grid-starter``;
a relative path is resolved against this project's root). Nothing is written.

Usage:
    python3 scripts/inspect_op_schema.py                 # default series
    python3 scripts/inspect_op_schema.py --series 2775953
    python3 scripts/inspect_op_schema.py --list          # valid Cloud9 series
"""

from __future__ import annotations

import argparse
import csv
import json
import os
import statistics
import sys
from collections import Counter, defaultdict
from datetime import datetime
from pathlib import Path

try:  # Python 3.14+
    from compression import zstd as _zstd

    def open_zst(path: Path):
        return _zstd.open(path, "rt", encoding="utf-8")
except ImportError:  # Python <= 3.13: pip install zstandard
    import zstandard as _zstd  # type: ignore[no-redef]

    def open_zst(path: Path):
        return _zstd.open(path, "rt", encoding="utf-8")


PROJECT_ROOT = Path(__file__).resolve().parents[1]
DEFAULT_SERIES = "2843069"  # Cloud9 vs NRG, VCT Americas Stage 2 2025 Playoffs (has Operator + Odin)
C9_TEAM_NAMES = {"Cloud9", "Cloud9 GC"}
TRACKED_ITEMS = ("operator", "odin")
ROUND_CLOCK_START = 100  # game-set-gameClock value at round-ended-freezetime
PLANT_CLOCK_START = 45   # game-set-gameClock value at player-completed-plantBomb
BUCKETS = ((0, 20, "0-20s"), (20, 40, "20-40s"), (40, float("inf"), "40s+"))


# ----------------------------------------------------------------------------
# helpers
# ----------------------------------------------------------------------------

def data_dir() -> Path:
    p = Path(os.environ.get("STL_DATA_DIR", "../stl-hackathon-2026-grid-starter")).expanduser()
    return p if p.is_absolute() else (PROJECT_ROOT / p).resolve()


def ts(s: str) -> datetime:
    return datetime.fromisoformat(s.replace("Z", "+00:00"))


def shape(o, depth: int = 0, max_depth: int = 3, max_keys: int = 14):
    """Compact structural summary: keys + one sample per list + truncated scalars."""
    if isinstance(o, dict):
        if depth >= max_depth:
            return f"{{…{len(o)} keys}}"
        out = {k: shape(v, depth + 1, max_depth, max_keys) for k, v in list(o.items())[:max_keys]}
        if len(o) > max_keys:
            out["…"] = f"+{len(o) - max_keys} keys"
        return out
    if isinstance(o, list):
        if not o:
            return []
        return [shape(o[0], depth + 1, max_depth, max_keys), f"…len={len(o)}"]
    r = repr(o)
    return r if len(r) <= 40 else r[:37] + "…"


def show(label: str, obj, **kw) -> None:
    print(f"  {label}: {json.dumps(shape(obj, **kw), ensure_ascii=False)}")


def section(title: str) -> None:
    print(f"\n{'=' * 78}\n{title}\n{'=' * 78}")


def bucket(sec: float) -> str:
    for lo, hi, name in BUCKETS:
        if lo <= sec < hi:
            return name
    return "pre-freezetime-end"


def player_pos(role: dict | None):
    st = (role or {}).get("state") or {}
    g = st.get("game")
    if isinstance(g, dict):
        p = g.get("position")
        if isinstance(p, dict) and "x" in p and "y" in p:
            return p
    return None


def read_csv(path: Path) -> list[dict]:
    with open(path, newline="", encoding="utf-8") as f:
        return list(csv.DictReader(f))


# ----------------------------------------------------------------------------
# metadata (index first; no feed is opened here)
# ----------------------------------------------------------------------------

def load_meta(root: Path):
    teams = read_csv(root / "meta" / "teams.csv")
    c9_ids = {r["team_id"]: r["name"] for r in teams if r["title"] == "val" and r["name"] in C9_TEAM_NAMES}
    series = {r["series_id"]: r for r in read_csv(root / "val" / "series.csv")}
    games = defaultdict(list)
    for r in read_csv(root / "meta" / "games.csv"):
        if r["title"] == "val":
            games[r["series_id"]].append(r)
    return c9_ids, series, games


def valid_c9_series(c9_ids, series, games) -> list[str]:
    out = []
    for sid, rows in games.items():
        if sid not in series or not rows:
            continue
        involves = any({g["team1_id"], g["team2_id"]} & c9_ids.keys() for g in rows)
        if involves and all(g["session_valid"] == "True" and g["finished"] == "True" for g in rows):
            out.append(sid)
    return sorted(out)


# ----------------------------------------------------------------------------
# main inspection
# ----------------------------------------------------------------------------

def inspect(path: Path, c9_ids: dict[str, str]) -> None:
    type_counts: Counter = Counter()
    first_seen: dict[str, dict] = {}

    # game / round tracking
    cur_game = None
    rolled_back_games: set[str] = set()
    maps: dict[str, dict] = {}
    rnd: dict[str, dict] = {}            # game_id -> current round info
    round_durations = []                  # (game, round, live_seconds)
    freeze_durations = []
    clock_checks = {"pre_plant": [], "post_plant": [], "clamped_at_0": []}  # abs error seconds
    clock_in_partial = Counter()
    paused_full_states = 0
    gameclock_stops = []                  # (type, in_live_round)
    set_clock_values: Counter = Counter()  # (value, sibling event type)

    # positions
    pos_avail: dict[tuple, list[int]] = defaultdict(lambda: [0, 0])  # (type, role) -> [with, total]
    full_pos: dict[str, list[int]] = defaultdict(lambda: [0, 0])     # full-state type -> [with pos, players]
    out_of_bounds: dict[str, list[int]] = defaultdict(lambda: [0, 0])  # map name -> [outside, total]
    last_pos: dict[str, tuple] = {}
    staleness: dict[str, list[int]] = defaultdict(lambda: [0, 0])    # dt bucket -> [unchanged, total]
    pos_sample = None

    # weapons / inventory
    inv_item_ids: Counter = Counter()
    inv_sample = None
    holders_at_fe: Counter = Counter()        # (team label, item) -> player-rounds holding it after buy phase
    item_events: Counter = Counter()          # (type, item id) for every *-item event
    partial_inventory: Counter = Counter()    # non-full event types whose actor.state.game has inventory
    item_event_sample = None
    kill_weapons: Counter = Counter()
    weaponkills_delta_shapes: Counter = Counter()
    tracked_kills = []                        # dicts
    dmg_sources: Counter = Counter()
    purchase_samples: dict[str, dict] = {}
    elapsed_by_type: dict[str, Counter] = defaultdict(Counter)

    team_label = lambda tid: f"{c9_ids[tid]}({tid})" if tid in c9_ids else f"opp({tid})"

    with open_zst(path) as f:
        for line in f:
            env = json.loads(line)
            at = ts(env["occurredAt"])
            env_types = [e["type"] for e in env["events"]]
            for e in env["events"]:
                t = e["type"]
                type_counts[t] += 1
                ss = e.get("seriesState") or {}
                is_full = bool(e.get("includesFullState") and ss)
                actor, target = e.get("actor") or {}, e.get("target") or {}

                # ---- game lifecycle -------------------------------------------------
                if t == "series-started-game":
                    cur_game = target.get("id")
                elif t == "series-!started-game":
                    rolled_back_games.add(target.get("id"))
                g_id = cur_game
                game_state = None
                for gs in ss.get("games") or []:
                    if gs.get("id") == g_id:
                        game_state = gs
                if game_state and "map" in game_state and g_id not in maps:
                    maps[g_id] = game_state["map"]
                if game_state and not is_full and "clock" in game_state:
                    clock_in_partial[t] += 1

                # ---- example capture for key structural events ----------------------
                if t in ("series-started-game", "game-started-round", "round-started-freezetime",
                         "round-ended-freezetime", "game-set-gameClock", "game-ended-round",
                         "player-completed-plantBomb", "player-purchased-item", "player-!purchased-item",
                         "player-pickedUp-item", "player-dropped-item") and t not in first_seen:
                    first_seen[t] = {
                        "occurredAt": env["occurredAt"],
                        "includesFullState": e.get("includesFullState"),
                        "actor": {"type": actor.get("type"), "id": actor.get("id"),
                                  "stateDelta": actor.get("stateDelta")},
                        "target": {"type": target.get("type"), "id": target.get("id"),
                                   "stateDelta": target.get("stateDelta")},
                    }

                # ---- rounds & clock ---------------------------------------------------
                r = rnd.get(g_id)
                if t == "game-started-round":
                    rnd[g_id] = r = {"id": target.get("id"), "start": at, "fe": None, "plant": None, "ended": False}
                elif t == "game-!started-round":
                    rnd.pop(g_id, None)
                    r = None
                elif t == "round-ended-freezetime" and r:
                    r["fe"] = at
                    freeze_durations.append((at - r["start"]).total_seconds())
                elif t == "round-!ended-freezetime" and r:
                    r["fe"] = None
                elif t == "player-completed-plantBomb" and r:
                    r["plant"] = at
                elif t == "player-!completed-plantBomb" and r:
                    r["plant"] = None
                elif t == "game-ended-round" and r:
                    if r["fe"]:
                        round_durations.append((g_id, r["id"], (at - r["fe"]).total_seconds()))
                    r["ended"] = True
                elif t == "game-!ended-round" and r:
                    r["ended"] = False
                elif t == "game-set-gameClock":
                    others = [x for x in env_types if x != t]
                    set_clock_values[((target.get("state") or {}).get("currentSeconds"),
                                      others[0] if others else "-")] += 1
                live = bool(r and r["fe"] and not r["ended"])
                if t in ("game-stopped-gameClock", "game-started-gameClock"):
                    gameclock_stops.append((t, live))

                if is_full and game_state and game_state.get("paused"):
                    paused_full_states += 1
                # Verify wall-clock round-elapsed against GRID's countdown clock. Partial states
                # carry games[].clock = {id, type, currentSeconds}; full states add ticking/ticksBackwards.
                clk = (game_state or {}).get("clock") or {}
                if (live and isinstance(clk.get("currentSeconds"), (int, float))
                        and t not in ("round-ended-freezetime", "player-completed-plantBomb", "game-set-gameClock")):
                    if clk["currentSeconds"] <= 0:
                        clock_checks["clamped_at_0"].append(0.0)
                    elif r["plant"]:
                        exp = PLANT_CLOCK_START - (at - r["plant"]).total_seconds()
                        clock_checks["post_plant"].append(abs(exp - clk["currentSeconds"]))
                    else:
                        exp = ROUND_CLOCK_START - (at - r["fe"]).total_seconds()
                        clock_checks["pre_plant"].append(abs(exp - clk["currentSeconds"]))

                # ---- full-state snapshots: positions + inventory ------------------
                if is_full and game_state:
                    for team in game_state.get("teams") or []:
                        for p in team.get("players") or []:
                            full_pos[t][1] += 1
                            if isinstance(p.get("position"), dict):
                                full_pos[t][0] += 1
                            items = (p.get("inventory") or {}).get("items") or []
                            for it in items:
                                inv_item_ids[it.get("id")] += 1
                                if it.get("id") in TRACKED_ITEMS and inv_sample is None:
                                    inv_sample = {"player": p.get("name"), "team": team_label(team.get("id")),
                                                  "event": t, "item": it}
                            if t == "round-ended-freezetime":
                                for it in items:
                                    if it.get("id") in TRACKED_ITEMS:
                                        holders_at_fe[(team_label(team.get("id")), it["id"])] += 1

                # ---- purchases (if this feed has them) --------------------------------
                if "purchased-item" in t and t not in purchase_samples:
                    purchase_samples[t] = {"actor_state": actor.get("state"), "target": target}

                # ---- item pick-up / drop of tracked weapons --------------------------
                if not is_full and "inventory" in (((actor.get("state") or {}).get("game")) or {}):
                    partial_inventory[t] += 1
                if t.endswith("-item"):
                    item_events[(t, target.get("id"))] += 1
                    if item_event_sample is None:
                        item_event_sample = {"type": t, "target.state": target.get("state"),
                                             "actor.stateDelta.game": (actor.get("stateDelta") or {}).get("game")}

                # ---- weapons on kills & damage ----------------------------------------
                if t == "player-killed-player":
                    wk = ((actor.get("stateDelta") or {}).get("round") or {}).get("weaponKills") or {}
                    weaponkills_delta_shapes[tuple(sorted(wk.values()))] += 1
                    for w in wk:
                        kill_weapons[w] += 1
                    weapon = next(iter(wk), None)
                    if weapon in TRACKED_ITEMS:
                        elapsed = (at - r["fe"]).total_seconds() if live else None
                        tracked_kills.append({
                            "weapon": weapon,
                            "killer_team": team_label((actor.get("state") or {}).get("teamId")),
                            "elapsed": elapsed,
                            "post_plant": bool(r and r["plant"]),
                            "killer_pos": player_pos(actor) is not None,
                            "victim_pos": player_pos(target) is not None,
                        })
                if t == "player-damaged-player":
                    for src in ((actor.get("stateDelta") or {}).get("round") or {}).get("damageDealtSources") or []:
                        dmg_sources[(src.get("source") or {}).get("name")] += 1

                # ---- positions on player events -------------------------------------
                for role_name, role in (("actor", actor), ("target", target)):
                    if role.get("type") != "player":
                        continue
                    pos = player_pos(role)
                    rec = pos_avail[(t, role_name)]
                    rec[1] += 1
                    if pos is None:
                        continue
                    rec[0] += 1
                    if pos_sample is None:
                        pos_sample = {"type": t, "path": f"{role_name}.state.game.position", "value": pos}
                    m = maps.get(g_id) or {}
                    b = m.get("bounds")
                    if b:
                        oob = out_of_bounds[m.get("name")]
                        oob[1] += 1
                        if not (b["min"]["x"] <= pos["x"] <= b["max"]["x"] and b["min"]["y"] <= pos["y"] <= b["max"]["y"]):
                            oob[0] += 1
                    if role_name == "actor" and not t.startswith("player-!"):
                        pid = role.get("id")
                        prev = last_pos.get(pid)
                        if prev:
                            dt = (at - prev[0]).total_seconds()
                            key = "<0.2s" if dt < 0.2 else "0.2-1s" if dt < 1 else "1-2s" if dt < 2 else ">=2s"
                            staleness[key][1] += 1
                            if (prev[1]["x"], prev[1]["y"]) == (pos["x"], pos["y"]):
                                staleness[key][0] += 1
                        last_pos[pid] = (at, pos)
                        if live:
                            elapsed_by_type[t][bucket((at - r["fe"]).total_seconds())] += 1
                        elif r and r["ended"]:
                            elapsed_by_type[t]["post-round"] += 1
                        elif r:
                            elapsed_by_type[t]["buy-phase"] += 1

    # ========================================================================
    # report
    # ========================================================================
    section("0. Feed overview")
    print(f"  file: {path.name}   envelopes' event types: {len(type_counts)}   events: {sum(type_counts.values())}")
    rel = [k for k in type_counts if any(s in k for s in
           ("round", "freezetime", "Clock", "purchas", "item", "killed", "plantBomb", "game"))]
    for k in sorted(rel, key=lambda k: -type_counts[k]):
        print(f"    {type_counts[k]:5d}  {k}")
    if rolled_back_games:
        print(f"  rolled-back game ids (series-!started-game): {sorted(rolled_back_games)}")

    section("1. map.name / map.bounds   (path: seriesState.games[].map)")
    for gid, m in maps.items():
        flag = "  [ROLLED BACK]" if gid in rolled_back_games else ""
        print(f"  game {gid[:8]}…  name={m.get('name')!r}  bounds={m.get('bounds')}{flag}")

    section("2. Round lifecycle & clock")
    for t in ("game-started-round", "round-started-freezetime", "round-ended-freezetime",
              "game-set-gameClock", "player-completed-plantBomb", "game-ended-round"):
        if t in first_seen:
            fs = first_seen[t]
            print(f"  -- {t}  (occurredAt={fs['occurredAt']}, includesFullState={fs['includesFullState']})")
            show("actor", fs["actor"], max_depth=4)
            show("target", fs["target"], max_depth=3)
    print("\n  game-set-gameClock values (currentSeconds, sibling event in same envelope):")
    for (v, sib), n in set_clock_values.most_common():
        print(f"    {n:4d}  currentSeconds={v!r:<5} with {sib}")
    if freeze_durations:
        fd = sorted(freeze_durations)
        print(f"\n  freeze time (game-started-round -> round-ended-freezetime): "
              f"median={statistics.median(fd):.2f}s  min={fd[0]:.2f}s  max={fd[-1]:.2f}s  n={len(fd)}")
    if round_durations:
        ld = sorted(d for *_, d in round_durations)
        print(f"  live round (round-ended-freezetime -> game-ended-round): "
              f"median={statistics.median(ld):.2f}s  min={ld[0]:.2f}s  max={ld[-1]:.2f}s  n={len(ld)}")
    print("  clock check: |expected - games[].clock.currentSeconds| on every live-round event state")
    print("    expected = 100 - (occurredAt - round-ended-freezetime)  or, after plant, 45 - (occurredAt - plant)")
    for k in ("pre_plant", "post_plant"):
        errs = clock_checks[k]
        if errs:
            within = sum(x < 1.0 for x in errs)
            print(f"    [{k}] n={len(errs)} median={statistics.median(errs):.3f}s max={max(errs):.3f}s "
                  f"within 1s (integer clock) = {within}/{len(errs)}")
    print(f"    clock already clamped at 0 (excluded): {len(clock_checks['clamped_at_0'])}")
    print(f"  full states with game.paused=true: {paused_full_states}")
    print(f"  gameClock stop/start events (type, during live round?): {Counter(gameclock_stops).most_common()}")
    print(f"  partial (non-full) states carrying games[].clock: {sum(clock_in_partial.values())} events "
          f"across {len(clock_in_partial)} types (e.g. {', '.join(t for t, _ in clock_in_partial.most_common(4))})")

    section("3. Purchases & Operator/Odin inventory")
    for t in ("player-purchased-item", "player-!purchased-item"):
        print(f"  {t}: {type_counts.get(t, 0)} events")
        if t in purchase_samples:
            show("    sample", purchase_samples[t], max_depth=4)
    print(f"\n  inventory item ids seen in full states (player-snapshots): "
          f"{', '.join(f'{k}={v}' for k, v in inv_item_ids.most_common())}")
    if inv_sample:
        print("  sample inventory item (path: seriesState.games[].teams[].players[].inventory.items[]):")
        show("    ", inv_sample, max_depth=3)
    print("  player-rounds holding tracked item at round-ended-freezetime (post-buy snapshot):")
    for (team, item), n in sorted(holders_at_fe.items()):
        print(f"    {team:<22} {item:<9} {n}")
    print(f"  *-item events by (type, target.id): {dict(item_events) or 'none'}")
    if item_event_sample:
        show("  sample item event", item_event_sample, max_depth=4)
    print(f"  non-full events whose actor.state.game carries inventory: {dict(partial_inventory) or 'none'}")
    print(f"\n  kill weapon (actor.stateDelta.round.weaponKills keys): {dict(kill_weapons.most_common())}")
    print(f"  weaponKills delta value-shapes (sorted values per kill): {dict(weaponkills_delta_shapes)}")
    print(f"  damage weapon (actor.stateDelta.round.damageDealtSources[].source.name), tracked: "
          f"{ {k: dmg_sources[k] for k in TRACKED_ITEMS} }")
    if tracked_kills:
        agg = Counter((k["weapon"], k["killer_team"], bucket(k["elapsed"]) if k["elapsed"] is not None else "n/a")
                      for k in tracked_kills)
        print("  Operator/Odin kills by (weapon, killer team, round-elapsed bucket):")
        for key, n in sorted(agg.items()):
            print(f"    {n:3d}  {key}")
        print(f"    with killer position: {sum(k['killer_pos'] for k in tracked_kills)}/{len(tracked_kills)}, "
              f"with victim position: {sum(k['victim_pos'] for k in tracked_kills)}/{len(tracked_kills)}, "
              f"post-plant: {sum(k['post_plant'] for k in tracked_kills)}")

    section("4. Player position {x, y} availability")
    if pos_sample:
        print(f"  sample: {pos_sample}")
    print("  event type / role -> events with state.game.position / total")
    for (t, role), (w, n) in sorted(pos_avail.items(), key=lambda kv: -kv[1][1]):
        print(f"    {w:5d}/{n:<5d} {t} [{role}]")
    print("  full-state snapshots -> players with position / players")
    for t, (w, n) in sorted(full_pos.items(), key=lambda kv: -kv[1][1]):
        print(f"    {w:5d}/{n:<5d} {t}")
    print("  positions outside map.bounds, per map: " + ", ".join(
        f"{name}={o}/{n}" for name, (o, n) in out_of_bounds.items()))
    print("  same-player consecutive actor positions: unchanged / pairs, by time gap")
    for k in ("<0.2s", "0.2-1s", "1-2s", ">=2s"):
        u, n = staleness.get(k, [0, 0])
        if n:
            print(f"    {k:<7} {u:5d}/{n:<5d} ({100 * u / n:.0f}% identical)")
    print("\n  round-elapsed bucket (occurredAt - round-ended-freezetime occurredAt) per actor event type:")
    for t in ("player-killed-player", "player-damaged-player", "player-used-ability",
              "player-pickedUp-item", "player-dropped-item"):
        if t in elapsed_by_type:
            c = elapsed_by_type[t]
            print(f"    {t:<24} " + "  ".join(f"{b}={c.get(b, 0)}" for b in
                                              ("buy-phase", "0-20s", "20-40s", "40s+", "post-round")))


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--series", default=DEFAULT_SERIES, help=f"GRID series id (default {DEFAULT_SERIES})")
    ap.add_argument("--list", action="store_true", help="list valid Cloud9 VALORANT series from meta/ and exit")
    args = ap.parse_args()

    root = data_dir()
    if not (root / "val" / "series.csv").is_file():
        print(f"STL data not found at {root} (set STL_DATA_DIR)", file=sys.stderr)
        return 2
    c9_ids, series, games = load_meta(root)
    valid = valid_c9_series(c9_ids, series, games)

    section("Cloud9 team ids (meta/teams.csv, title=val)")
    for tid, name in c9_ids.items():
        print(f"  {name}: team_id={tid}")
    if args.list:
        for sid in valid:
            s = series[sid]
            print(f"  {sid}  {s['scheduled_start'][:10]}  {s['event']} / {s['stage']}  {s['teams']}")
        return 0

    if args.series not in valid:
        print(f"series {args.series} is not a valid Cloud9 VALORANT series (see --list)", file=sys.stderr)
        return 2
    s = series[args.series]
    print(f"  selected: {args.series}  {s['event']} / {s['stage']}  {s['teams']}  (valid Cloud9 series: {len(valid)})")
    for g in sorted(games[args.series], key=lambda g: int(g["game_number"])):
        print(f"    map {g['game_number']}: {g['map']:<9} {g['team1_name']} {g['team1_score']}-"
              f"{g['team2_score']} {g['team2_name']}  session_valid={g['session_valid']}")
    inspect(root / s["file"], c9_ids)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
