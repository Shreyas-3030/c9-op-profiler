# GRID VALORANT schema notes for the Cloud9 Operator profiler

Verified by streaming one feed with `scripts/inspect_op_schema.py`. That script is read-only: it decompresses in memory one line at a time and never prints a whole envelope. The notes contain paths and structure only. No GRID data is stored in this repo.

```bash
# STL_DATA_DIR defaults to ../stl-hackathon-2026-grid-starter (relative to the project root)
python3 scripts/inspect_op_schema.py --list            # Cloud9 team ids + every valid Cloud9 series
python3 scripts/inspect_op_schema.py                   # default: series 2843069
python3 scripts/inspect_op_schema.py --series 2972904  # any valid Cloud9 series
```

Needs Python 3.14+ (`compression.zstd`), or `pip install zstandard` on older versions. One series runs in about 2.5 s.

## 1. Cloud9 identifiers (from `meta/`)

| Team | `meta/teams.csv` `team_id` (title `val`) | Series | Events |
|---|---|---|---|
| Cloud9 | `79` | 19 | VCT Americas Kickoff / Stage 1 / Stage 2 2025 |
| Cloud9 GC | `3429` | 9 | Game Changers NA Split 2 2026 |

All 28 Cloud9 series in `val/series.csv` have `session_valid=True` and `finished=True` for every map in `meta/games.csv`.

Three valid series used as references:

| series_id | Event / stage | Teams | Maps | Notes |
|---|---|---|---|---|
| **2843069** | VCT Americas Stage 2 2025 / Playoffs | Cloud9 vs NRG | haven 13-10, corrode 2-13, lotus 10-13 | **Inspected here.** Has both Operator and Odin. |
| 2775953 | VCT Americas Stage 1 2025 / Regular Season | Cloud9 vs NRG | lotus 6-13, fracture 13-5, pearl 13-9 | Contains one rolled-back game (`series-!started-game`) |
| 2972904 | Game Changers NA Split 2 2026 / Swiss | Cloud9 GC vs :3 | lotus 13-7, summit 6-13, split 11-13 | Cloud9 GC; heavy Operator use; summit bounds problem (see §5) |

## 2. Envelope and event basics (as relied on below)

- Envelope: `occurredAt` (UTC ISO-8601, ms precision), `sequenceNumber`, `events[]`.
- Event: `type`, `actor{type,id,state,stateDelta}`, `target{…}`, `seriesState`, `seriesStateDelta`, `includesFullState`.
- `grid-started-feed` has `includesFullState: true` but **no `seriesState` key**. Always use `e.get("seriesState")`.
- Player actor/target `state` is **scoped**: `actor.state = {id, name, teamId, side, series?, game?, round?}`. Per-map values (position, money, inventory, kills…) live under `actor.state.game`, not at the top level.

## 3. `map.name` and `map.bounds`

```
seriesState.games[].map = { id: str, name: str, bounds: { min: {x, y}, max: {x, y} } }
```

- First available on the `series-started-game` full state, and repeated on every later full state.
- `name` is lowercase (`"haven"`, `"corrode"`, `"lotus"`, …) and matches `meta/games.csv` `map`.
- Bounds are floats in centimetres. Example (lotus): `min {x: 300.0, y: -5500.0}`, `max {x: 11000.0, y: 6550.0}`.

## 4. Round lifecycle, clock, and round-elapsed time

### Events (all verified in 2843069)

| Event `type` | Full state? | Identity | Timestamp sources |
|---|---|---|---|
| `game-started-round` | yes | `target.id = "round-N"`, `target.stateDelta.sequenceNumber = N` | `occurredAt` = `target.stateDelta.startedAt` = `seriesState.games[].segments[round-N].startedAt` |
| `round-started-freezetime` | yes | `actor = round-N`, `target.id = "freezetime-N"` | `occurredAt` = `target.stateDelta.startedAt` |
| `round-ended-freezetime` | yes | `actor = round-N`, `target.id = "freezetime-N"`, `target.stateDelta.finished = true` | **`occurredAt` only (no `endedAt` field)** |
| `player-completed-plantBomb` | yes | `actor` = planter | `occurredAt` |
| `game-ended-round` | yes | `target.id = "round-N"`, `finished = true` | `occurredAt` |
| `game-set-gameClock` | no | `target.type = "gameClock"` | `target.state.currentSeconds` |

Rounds nest as `seriesState.games[].segments[]` (`type: "round"`), and each round has `segments[]` (`type: "freezetime"`). A round segment carries `id, sequenceNumber, started, finished, startedAt, duration (ISO-8601, e.g. "PT28.538S"), teams[]`. Segment `teams[].winType` records how the round was won.

Undo events seen in Cloud9 feeds: `game-!started-round`, `round-!started-freezetime`, `round-!ended-freezetime`, `game-!ended-round`, `player-!completed-plantBomb`, `series-!started-game`. A replay must reverse them.

### Clock

```
seriesState.games[].clock
  full state:    { id, type: "gameClock", ticking: bool, ticksBackwards: bool, currentSeconds: int }
  partial state: { id, type: "gameClock", currentSeconds: int }   # on most player events
```

`game-set-gameClock` always arrives in the **same envelope** as a phase change, and nowhere else:

| `currentSeconds` set to | Sibling event | Count in 2843069 |
|---|---|---|
| `30` | `round-started-freezetime` | 61 |
| `100` | `round-ended-freezetime` | 61 |
| `45` | `player-completed-plantBomb` | 43 |

The clock counts down (`ticksBackwards: true`). Its integer `currentSeconds` resets to 45 at the plant, so on its own it cannot give round-elapsed time after a plant.

### How to compute round-elapsed time (verified)

```
round_elapsed_s = event.occurredAt − occurredAt(round-ended-freezetime for the same game & round)
```

- **Verification:** `100 − elapsed` (before plant) or `45 − (occurredAt − plant.occurredAt)` (after plant) was compared with `games[].clock.currentSeconds` on every live-round event that carries a clock:
  - pre-plant: 2977/2977 within 1 s (median 0.33 s)
  - post-plant: 1273/1273 within 1 s (median 0.31 s)

  The 1 s tolerance only reflects the integer clock. 32 events after the clock had already clamped at 0 were excluded. The same check gave 2706/2706 and 870/870 on 2972904.
- **Pauses:** no full state had `game.paused = true`. All `game-stopped-gameClock` / `game-started-gameClock` events fall between maps, never inside a live round. Wall-clock time is therefore accurate for these series. Keep the `paused` check and the clock cross-check in the pipeline as guards.
- **Define "live" correctly:** a round is live from `round-ended-freezetime` until `game-ended-round`. Events between `game-ended-round` and the next `game-started-round` must not count toward the previous round. Not handling this produced 7 s errors in an early script version.
- **Freeze time:** `game-started-round → round-ended-freezetime` has median 28.57 s. Round 1 of a map can include pre-match waiting (524.8 s max), which is why freeze start must not be used as the time origin.
- **Live round length** (`round-ended-freezetime → game-ended-round`): median 97.7 s, range 34.1–146.5 s (includes post-plant time).
- **Buckets:** 0–20 s, 20–40 s, 40 s+ are `0 ≤ e < 20`, `20 ≤ e < 40`, `e ≥ 40`. Player events before `round-ended-freezetime` belong to the buy phase (518 ability casts, 89 spike pick-ups in 2843069) and must be dropped or labelled separately.

Kill timing in 2843069: 0–20 s = 36, 20–40 s = 71, 40 s+ = 328, buy phase = 0.

## 5. Player position `{x, y}`

| Where | Path | Availability in 2843069 |
|---|---|---|
| Kills | `actor.state.game.position`, `target.state.game.position` | 435/435 killer, 435/435 victim |
| Damage | `actor.state.game.position`, `target.state.game.position` | 1848/1848 each |
| Ability casts | `actor.state.game.position` (target is the `ability`) | 2192/2192 |
| Item pick-up/drop, plant, defuse, ult orb | `actor.state.game.position` | 100% |
| Full-state snapshots | `seriesState.games[].teams[].players[].position` | 100% for all players at `game-started-round`, `round-started-freezetime`, `round-ended-freezetime`, `player-completed-plantBomb`, `game-ended-round`, `series-ended-game`; **missing** at `series-started-game` / `game-started-gameClock` |

- Shape: `{ "x": float, "y": float }` in centimetres. There is no z in the GRID feed. For 3D cast position and aim, join the ability supplement on `grid_event_id == events[].id` (see `val-ability-supplements/README.md`).
- **Positions are sampled at about 1 Hz in both feeds checked.** For one player's consecutive events, the position is identical in 96% of pairs under 0.2 s apart and 50% of pairs 0.2–1 s apart, but only about 2% of pairs 1 s or more apart. Treat a feed position as up to about 1 s stale; an Operator holder repositioning mid-fight will show the last sample. 2972904 (GC 2026) gives the same pattern (96% / 52% / 2%).
- **Bounds:** 0/7227 positions fall outside `map.bounds` in 2843069. In 2972904, **summit** has 461/1712 outside bounds: the observed range is x ∈ [-50910, 12600], y ∈ [-1249, 12437] against bounds x ∈ [300, 12700], y ∈ [-50, 10250]. lotus and split had 0. Validate or clamp per map, and filter extreme outliers, before drawing heatmaps.

## 6. Purchases and Operator / Odin

### Purchase events: absent

`player-purchased-item` and `player-!purchased-item` occur **0 times in all 28 Cloud9 series** (substring scan of every Cloud9 feed). Purchases have to be inferred.

### Inventory (snapshots only)

```
seriesState.games[].teams[].players[].inventory.items[] =
  { id: "operator" | "odin" | "vandal" | …, name: "Operator" | "Odin" | …,
    statePath: [{id}], quantity: int, equipped: int, stashed: int }
```

- Item ids are lowercase (`operator`, `odin`). Display names are capitalised (`Operator`, `Odin`). Shields are `lightshield` / `heavyshield`.
- Inventory appears only in **full states** and in the `player-pickedUp-item` / `player-dropped-item` partial states. Every `*-item` event in 2843069 and 2972904 had `target.id = "spike"`. **Weapon pick-ups (e.g. a dropped Operator) are never emitted as events.**
- **Post-buy loadout = inventory at `round-ended-freezetime`.** Diffing it against `round-started-freezetime` gives the round's buys, with teammate drops mixed in. Player-rounds holding the weapon at freeze end in 2843069: Cloud9 Operator 5, Odin 1; NRG Operator 6, Odin 29. In 2972904: Cloud9 GC Operator 18, Odin 4.
- Later snapshots with inventory in the same round are `player-completed-plantBomb` and `game-ended-round`.

### Weapon actually used (between snapshots)

| Signal | Path | Notes |
|---|---|---|
| Kill weapon | `actor.stateDelta.round.weaponKills` → `{ "<weapon id>": 1 }` | Exactly one key with value 1 on 420/435 kills. 15 kills have none (presumably ability kills; not verified). Cumulative totals are in `actor.state.{series,game,round}.weaponKills`. |
| Damage weapon | `actor.stateDelta.round.damageDealtSources[].source.name` | Also has `damageAmount`, `occurrenceCount`, `damageTypes[]`. 2843069: operator 4, odin 155 damage records. |

Operator/Odin kills in 2843069: 3 Operator and 25 Odin. All 28 have both killer and victim positions, and 9 were post-plant.

## 7. Implications for the profiler

1. Index series via `meta/` (team ids `79`, `3429`). Keep only sessions with `session_valid=True`, and drop events for rolled-back game ids.
2. Per round: anchor time on `round-ended-freezetime.occurredAt`, track plant time, and close the round at `game-ended-round`.
3. Get Operator/Odin ownership from the freeze-end inventory snapshot. Get actual usage from `weaponKills` / `damageDealtSources` on kill and damage events, using their `actor.state.game.position` and `target.state.game.position`.
4. Expect positions to be up to about 1 s stale. Sanity-check them against `map.bounds`, especially on summit.
5. Write any derived cache to an ignored directory (e.g. `.data_cache/`). Never commit it.
