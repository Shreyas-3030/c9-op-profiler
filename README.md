# C9 // OP PROFILER — VALORANT Operator & Odin Tendency Profiler

> **Cloud9 x JetBrains: Sky's The Limit Hackathon 2026 — Category 1 (VALORANT / VCT Americas & Game Changers)**

Before a match, coaches have to find out where, when, and how often a team brings out the Operator or Odin. This profiler streams official GRID match feeds into a map-first dashboard so a coach can anti-strat an opponent's sniper, or self-scout Cloud9's own predictable setups, in minutes instead of hours of VOD review.

📖 **Best AI-Powered Workflow Story:** [`docs/AI_WORKFLOW_STORY.md`](docs/AI_WORKFLOW_STORY.md). It covers how Claude and JetBrains Junie built this inside IntelliJ IDEA + JetBrains Air, with commit references.

---

## Core Capabilities

- **Self-Scout vs. Opponent Anti-Strat modes.** Pick Cloud9 (VCT Americas `79` or Game Changers `3429`) and the insights are framed as *Predictability Warnings*. Pick any other team and they become *counter-strategies*.
- **Aligned official VALORANT minimaps and callouts.** Holder, kill, and death positions are drawn on Riot's minimap art, and every hotspot is labelled with the nearest official callout (e.g. "A Main"). The swapped-axis world → minimap transform was checked on all 12 maps in the data: 97.5–100% of positions land on walkable pixels, and every mirrored, rotated, or transposed alternative scores ≤ 80%.
- **Round Clock timing windows.** Engagements are bucketed into `0-20s`, `20-40s`, and `40s+` from the moment the barrier drops. You can see whether a sniper takes the opening pick or plays for retakes.
- **Economy & Possession Shift Timeline.** Shows how each Operator/Odin was acquired (bought vs. saved/carried vs. picked up), round win rate with vs. without the Op, top carriers by player and agent, and a round-by-round timeline of who held it.
- **Deterministic, evidence-backed insights.** No LLM-generated text at runtime. Every recommendation is a fixed template filled with counts (`n/d`, %), and each one shows its evidence and a sample-size confidence level (medium at ≥ 6 rounds, high at ≥ 15).
- **One-click Markdown brief export.** **Copy brief** turns the current filtered view (scope, sample, summary, every recommendation) into Markdown you can paste into a coach doc or Discord.
- **Filters:** team, map, player, agent, side, weapon (Operator / Odin / both), patch, time window, and max series.

## Architecture & Data Integrity

```
GRID .jsonl.zst feeds ──► backend/parser.py ──► .data_cache/ (gitignored) ──► backend/analytics.py ──► FastAPI /api/* ──► React dashboard
   (sibling repo)        streaming, 1 line at a time   small per-series JSON     aggregation + insights                  (Vite + TS + Tailwind)
```

- **Streaming zstd parser (FastAPI backend).** Each series feed is decompressed in memory one line at a time (stdlib `compression.zstd` on Python 3.14+, `zstandard` on older versions) and never written to disk. Series are parsed in parallel, and only a small derived summary per series is cached in the gitignored `.data_cache/`.
- **Freezetime delta analysis.** Post-buy loadouts are read from the full-state inventory at `round-ended-freezetime`. GRID emits no purchase events, so the parser infers acquisition (bought / saved / picked up) by comparing freeze-start and freeze-end inventories with the previous round.
- **Elapsed round-clock normalization.** `elapsed = occurredAt − occurredAt(round-ended-freezetime)`, cross-checked against the in-game clock (100 s round, 45 s post-plant) with a 1.5 s tolerance. Buy-phase and post-round events are not attributed to the round.
- **Rollback and validity handling.** Restarted feed sessions, `series-!started-game` rollbacks, and round-level undo events are reversed. Only games with `session_valid == True` in `meta/games.csv` are counted.
- **Outlier clipping.** GRID's `map.bounds` are too tight on maps like **Summit** (~25% of real positions fall just outside). Positions within a 25% soft margin are clamped and flagged. Anything beyond that (e.g. Summit `x = −50910`) is excluded from heatmaps and only counted in QC.
- **Frontend:** React 19 + Vite + TypeScript + Tailwind CSS v4. The dark, map-first VCT layout keeps the hero map, hotspot table, and tactical brief in sync on hover.
- **Zero GRID redistribution.** GRID data is read from a sibling clone and never copied, committed, or embedded. `.gitignore` blocks `*.zst`, `*.jsonl`, `*.parquet`, `*.sqlite`, `*.duckdb`, and `.data_cache/`. The schema notes in [`docs/SCHEMA_NOTES.md`](docs/SCHEMA_NOTES.md) record paths and structure only. Minimap art and callouts come from the public valorant-api.com, not GRID.

## Local Setup & Testing

### Prerequisites

- **Python 3.11+** (3.14+ recommended; it ships `compression.zstd`. Older versions install `zstandard` automatically.)
- **Node.js LTS** (with npm)
- The official **GRID hackathon starter dataset** cloned as a **sibling directory**:

```
Projects/
├── c9-op-profiler/                    ← this repo
└── stl-hackathon-2026-grid-starter/   ← GRID data (never copied in here)
```

### 1. Backend

```bash
# from the repo root
python3 -m venv .venv
.venv/bin/pip install -r requirements.txt

# run the test suite (35 tests; data-dependent integration tests skip if the GRID dataset is absent)
.venv/bin/pytest

# start the API on http://127.0.0.1:8000
.venv/bin/uvicorn backend.main:app --port 8000
```

### 2. Frontend (second terminal)

```bash
cd frontend
npm install
npm run dev        # → http://localhost:5173
```

Open **http://localhost:5173**. It loads a Cloud9 self-scout profile by default. The first load of an uncached series streams it from the GRID feed, and later loads are served from `.data_cache/`.

### Configuration & health checks

| Variable | Default | Purpose |
|---|---|---|
| `STL_DATA_DIR` | `../stl-hackathon-2026-grid-starter` | Path to the GRID dataset clone, read by the backend |
| `VITE_API_BASE_URL` | `http://127.0.0.1:8000` | Backend URL for the frontend (see `frontend/.env.example`) |

- `GET /api/health` reports whether the dataset was found, the number of valid series, the parser version, and the cached series count.
- `GET /docs` opens the interactive OpenAPI (Swagger) docs for `/api/filters` and `/api/profile`.
- Example: `/api/profile?team_id=79&map_name=haven&side=defense&weapon=operator&time_window=0-20s&max_series=10`

## Repository Layout

| Path | What it is |
|---|---|
| `backend/parser.py` | Streaming GRID feed parser (sessions, rollbacks, round clock, loadouts, positions) |
| `backend/analytics.py` | Aggregation, hotspots, economy, deterministic insights |
| `backend/minimap.py`, `backend/valorant_maps.json` | Official minimap transform and callouts (generated by `scripts/sync_valorant_maps.py`) |
| `backend/meta_index.py`, `backend/main.py` | `meta/` CSV index and FastAPI app |
| `frontend/src/` | React dashboard (`components/`, `lib/brief.ts` Markdown export, `lib/minimaps.ts`) |
| `tests/` | Parser, analytics, and ASGI integration tests |
| `docs/` | [`SCHEMA_NOTES.md`](docs/SCHEMA_NOTES.md), [`AI_WORKFLOW_STORY.md`](docs/AI_WORKFLOW_STORY.md) |

## Legal & Attribution

C9 // OP PROFILER isn't endorsed by Riot Games and doesn't reflect the views or opinions of Riot Games or anyone officially involved in producing or managing Riot Games properties. Riot Games, and all associated properties are trademarks or registered trademarks of Riot Games, Inc.

Match data is provided by GRID under the Sky's The Limit 2026 hackathon data license and is **not** included in this repository. Project code is released under the [MIT License](LICENSE).
