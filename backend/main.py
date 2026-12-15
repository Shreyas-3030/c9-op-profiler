"""FastAPI app for the Cloud9 VALORANT Operator Tendency & Sniper Profiler.

Run:  .venv/bin/uvicorn backend.main:app --reload --port 8000
"""

from __future__ import annotations

from typing import Literal

from fastapi import FastAPI, HTTPException, Query
from fastapi.middleware.cors import CORSMiddleware

from . import parser as P
from .analytics import ProfileQuery, build_profile
from .meta_index import CLOUD9_TEAM_ID, CLOUD9_TEAM_IDS, cloud9_quick_select, data_dir, load_index

app = FastAPI(title="C9 Operator Profiler", version="0.1.0",
              description="Evidence-backed Operator/Odin tendencies from GRID VALORANT feeds.")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:5173", "http://127.0.0.1:5173"],
    allow_credentials=False,
    allow_methods=["GET"],
    allow_headers=["*"],
)


def _index():
    try:
        return load_index()
    except FileNotFoundError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc


@app.get("/api/health")
def health() -> dict:
    root = data_dir()
    ok = (root / "val" / "series.csv").is_file()
    cached = len(list(P.CACHE_DIR.glob("series_*.json"))) if P.CACHE_DIR.is_dir() else 0
    out = {"status": "ok" if ok else "data_missing", "data_dir_found": ok,
           "parser_version": P.PARSER_VERSION, "cached_series": cached}
    if ok:
        idx = _index()
        out["valid_series"] = len(idx.series)
    return out


@app.get("/api/filters")
def filters(team_id: str | None = Query(None, description="Restrict maps/patches/agents/players to one team")) -> dict:
    idx = _index()
    return {
        "teams": idx.list_teams(),
        "maps": idx.list_maps(team_id),
        "patches": idx.list_patches(team_id),
        "agents": idx.list_agents(team_id),
        "players": idx.list_players(team_id),
        "weapons": list(P.TRACKED_WEAPONS) + ["both"],
        "sides": ["all", "attack", "defense"],
        "time_windows": ["all", *P.WINDOWS],
        "cloud9": {"quick_select": cloud9_quick_select(idx), "default_team_id": CLOUD9_TEAM_ID,
                   "team_ids": list(CLOUD9_TEAM_IDS)},
    }


@app.get("/api/profile", description="""Operator/Odin profile with map heatmaps and hotspots. Hotspots retain their legacy grid zone and add a normalized centroid and compass sector; map_bounds contains the selected map's min/max coordinates when available.""")
def profile(
    team_id: str | None = Query(None, description="GRID team id (default: Cloud9 '79', or the player's latest team)"),
    map_name: str | None = Query(None, description="Filter to a map; its bounds are returned as map_bounds when available"),
    player_id: str | None = Query(None),
    agent: str | None = Query(None),
    side: Literal["all", "attack", "defense"] = Query("all"),
    weapon: Literal["operator", "odin", "both"] = Query("both"),
    patch: str | None = Query(None),
    time_window: Literal["all", "0-20s", "20-40s", "40s+"] = Query("all"),
    max_series: int = Query(10, ge=1, le=60),
    self_scout: bool = Query(False),
) -> dict:
    idx = _index()
    if not team_id and player_id:
        team_id = (idx.players.get(player_id) or {}).get("latest_team_id") or None
    team_id = team_id or CLOUD9_TEAM_ID
    if not any(team_id in s.team_ids for s in idx.series.values()):
        raise HTTPException(status_code=404, detail=f"team_id {team_id!r} has no valid VALORANT series")
    q = ProfileQuery(team_id=team_id, map_name=(map_name or None) and map_name.lower(), player_id=player_id or None,
                     agent=(agent or None) and agent.lower(), side=side, weapon=weapon, patch=patch or None,
                     time_window=time_window, max_series=max_series, self_scout=self_scout)
    return build_profile(idx, q)
