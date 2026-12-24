# AI-Powered Workflow Story — C9 // OP PROFILER

*Cloud9 x JetBrains: Sky's The Limit Hackathon 2026 · Category 1 (VALORANT)*
*Every claim below links to a commit in this repo. Run `git log --stat` to check them.*

## The Challenge & Multi-Agent Strategy inside IntelliJ IDEA + JetBrains Air

The goal was to turn 857 compressed GRID VALORANT feeds (~50–150× larger once decompressed) into a coach-ready Operator/Odin scouting tool in about a week, without committing a byte of licensed data.

We ran two agents side by side in **IntelliJ IDEA with JetBrains Air**, each on the work it was best at:

| Agent | Owned |
|---|---|
| **Claude (Opus 5.5, High reasoning for design, Medium for iteration)** | Heavy architecture, GRID schema discovery, the streaming parser, coordinate-transform math, and the full UI overhaul |
| **JetBrains Junie** | IDE-aware inspections, test-suite hardening, deprecation cleanup, and surgical cross-stack bug fixes |

The handoff contract: **the next agent starts from a green `pytest` run and a clean IDE inspection pass.**

## Where the Workflow Won

### 1. Schema discovery and streaming architecture without touching data hygiene

Before any feed was opened, `2c3dee9` hardened `.gitignore` against `*.zst`, `*.jsonl`, `*.parquet`, `*.sqlite`, `*.duckdb`, and `.data_cache/`. Claude then wrote a read-only inspector (`feaa5d9`, 503 lines) that streams one feed line by line and never prints a full envelope. Its findings went into `docs/SCHEMA_NOTES.md`, which records structure only, no data. The notes cover partial vs. full `seriesState`, rollback events, and the round clock, and they caught Summit's too-tight `map.bounds`.

Those notes became the spec for `c96778f`: a 2,062-line backend with an in-memory streaming parser that caches only small per-series summaries, a FastAPI app, and **17 tests**. The "Aggressive Forward" threshold was calibrated on 333 real defensive Operator/Odin setups across 28 Cloud9 series, not guessed.

### 2. Junie's IDE-inspection and test-hardening passes

Junie's first pass (`104fe8b`) changed 6 files (+214/−19). It removed the httpx deprecation warning raised by Starlette's `TestClient` by moving the integration tests to an **async `httpx.AsyncClient` over `ASGITransport`**. It also made the integration tests independent of cache state.

The suite grew with each agent's work, and every step stayed green:

- **17** tests (`c96778f`, Claude's baseline)
- **27** (`104fe8b`, Junie's synthetic edge cases for parser and analytics)
- **31** (`0bae01b`, Claude's minimap-transform tests)
- **35** (`5dc93df`, Junie's regression tests)

The final suite has **35 passing tests and 0 warnings**.

### 3. Verifying Riot's swapped-axis minimap transform, then rebuilding the UI around it

The first dashboard (`3738e18`) worked, but it plotted points on a plain grid. For `0bae01b` (32 files, +4,517/−1,411), Claude synced the official minimap transforms and callouts into one generated registry shared by backend and frontend. The tricky part is the **axis swap**: GRID world `y` drives the horizontal image axis.

Claude did not trust the formula as written. It tested every orientation against all cached positions and counted hits on walkable minimap pixels (±2 px):

| Map | Coverage |
|---|---|
| Haven, Lotus, Summit | **100%** |
| Corrode | **98.0%** |
| Abyss | **97.5%** (players falling off the map) |
| Every mirror, rotation, or transpose | **≤ 80%** |

Summit reaches 100% despite its bad GRID bounds. Four new tests lock the orientation in. With the transform trusted, the UI was rebuilt into a map-first VCT layout: a hero minimap with official callouts, a hotspot table, a round-clock panel, and a tactical brief. `1ccfd35` added the one-click **Copy brief** Markdown export and two-way hover sync between the map and the table.

### 4. Surgical cross-stack bug fixes with Junie

Manual QA turned up three bugs that crossed the Python/TypeScript boundary. Junie fixed all three in `5dc93df`, a 3-file change (`analytics.py`, `KpiStrip.tsx`, `test_analytics.py`, +78/−10):

- **Op-round denominators.** Hotspot shares counted mid-round pickup rounds in their denominator, so a share could disagree with the map's Op-round KPI. Hotspots now use the same freeze-end Op rounds as the rest of the map view.
- **101% defense posture.** Aggressive and Passive were each rounded on their own and could add up to 101%. Now Passive is defined as `100 − Aggressive`.
- **Map-name casing.** Insight text said "on corrode" instead of "on Corrode".

Junie added 4 regression tests, including the edge case of a map that has only pickup points.

## Key Takeaways for Building with JetBrains Air and Multi-Agent Loops

1. **Match the agent and reasoning tier to the task.** High-reasoning Claude paid off on open-ended problems (unknown schema, transform math, a UI redesign). Junie inside the IDE was faster and more precise on bounded, inspection-driven fixes.
2. **Make tests and IDE inspections the handoff contract.** Each agent started from a green, zero-warning suite. That let a 4,500-line redesign and a 10-line bug fix land on the same day (`0bae01b`, `5dc93df`) without regressions.
3. **Verify, don't trust.** The transform, the Summit bounds, and the aggression thresholds were all checked against real distributions before reaching a coach's screen.
4. **Lock down data hygiene before data access.** Hardening `.gitignore` before the first feed was opened meant neither agent could accidentally commit GRID data.
5. **Keep runtime insights deterministic.** AI built the tool, but the tool generates no AI text. Every recommendation is a template filled with counts.
