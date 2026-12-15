# C9 Operator Tendency & Sniper Profiler

Cloud9 x JetBrains: Sky's The Limit Hackathon 2026 — Category 1 (VALORANT / Game Changers).

## Backend (FastAPI)

```bash
python3 -m venv .venv && .venv/bin/pip install -r requirements.txt
export STL_DATA_DIR=../stl-hackathon-2026-grid-starter   # default; GRID data stays outside this repo
.venv/bin/uvicorn backend.main:app --reload --port 8000
.venv/bin/python -m pytest                               # integration tests skip if the data is absent
```

Endpoints: `GET /api/health`, `GET /api/filters`, `GET /api/profile?team_id=79&map_name=haven&side=defense&weapon=operator&time_window=0-20s&max_series=10`.
Parsed per-series summaries are cached in `.data_cache/` (gitignored, never commit).

Profile map hotspots keep their existing grid `zone` IDs and include `centroid: {x, y}` in normalized 0–1 map coordinates plus a readable `sector` (West/Center/East × South/Center/North; `bounds.min.y` is South). The top-level `map_bounds` returns `{min: {x, y}, max: {x, y}}` for the selected map, or the only map in scope, when available; it is `null` when multiple maps are in scope without a map filter or bounds are unavailable. Each map entry also includes its bounds.
