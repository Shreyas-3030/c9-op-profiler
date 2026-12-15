"""Analytics unit tests with synthetic profile summaries only."""

from __future__ import annotations

import asyncio
from pathlib import Path

import httpx
import pytest

from backend import analytics
from backend.analytics import ProfileQuery
from backend.main import app
from backend.meta_index import Game, MetaIndex, Series

BOUNDS = {"min": {"x": 300.0, "y": -50.0}, "max": {"x": 12700.0, "y": 10250.0}}
SERIES_ID = "synthetic-series"
GAME_ID = "synthetic-game"


def _index(team_id: str) -> MetaIndex:
    opponent_id = "opponent"
    game = Game(
        series_id=SERIES_ID, game_id=GAME_ID, game_number=1, map="summit", patch="10.00",
        started_at="2026-01-01T00:00:00Z", team_ids=(team_id, opponent_id),
        team_names=("Synthetic Cloud9", "Synthetic Opponent"), team_sides=("defender", "attacker"),
        team_scores=(13, 10), winner_team_id=team_id, session="1",
    )
    series = Series(
        series_id=SERIES_ID, event="Synthetic Event", stage="Test", scheduled_start=game.started_at,
        teams_label="Synthetic Cloud9 vs Synthetic Opponent", file="synthetic.jsonl.zst", games=[game],
    )
    return MetaIndex(
        root=Path("."), teams={team_id: {"name": "Synthetic Cloud9"}, opponent_id: {"name": "Synthetic Opponent"}},
        players={}, agents={}, series={SERIES_ID: series}, rosters={},
    )


def _summary(team_id: str, bounds: dict = BOUNDS) -> dict:
    return {
        "series_id": SERIES_ID,
        "rolled_back_game_ids": [],
        "games": [{
            "game_id": GAME_ID, "session": 1, "map": "summit", "bounds": bounds,
            "team_names": {team_id: "Synthetic Cloud9", "opponent": "Synthetic Opponent"},
            "players": {}, "rounds": [],
        }],
        "qc": {"positions": {}},
    }


@pytest.mark.parametrize(
    "nx,ny,zone,sector",
    [(0.85, 0.8, "H8", "North-East"), (0.5, 0.5, "E5", "Center"), (0.15, 0.15, "A1", "South-West")],
)
def test_hotspots_keep_grid_ids_and_add_normalized_centroid_and_sector(nx, ny, zone, sector):
    point = {
        "nx": nx, "ny": ny, "x": nx * 10000, "y": ny * 10000, "round_key": ("s", "g", 1),
        "window": "0-20s", "kind": "setup", "player_name": "Synthetic Player", "agent": "jett",
        "side": "defender", "classification": "Passive",
    }

    hotspot = analytics._hotspots([point], denom_rounds=1)[0]

    assert hotspot["zone"] == zone
    assert hotspot["centroid"] == {"x": nx, "y": ny}
    assert all(0 <= coordinate <= 1 for coordinate in hotspot["centroid"].values())
    assert hotspot["sector"] == sector


def test_invalid_positions_are_excluded_and_soft_overshoots_remain_clamped():
    record = {"map": "summit", "round": 1, "round_key": ("s", "g", 1), "series_id": "s", "game_id": "g"}
    invalid = {**record, "pos": {"status": "invalid"}}
    soft = {**record, "pos": {"status": "soft_oob", "nx": 1.0, "ny": 0.5, "x": 12800, "y": 5000,
                                "clamped": True}}

    assert analytics._point(invalid, "pos", "setup") is None
    point = analytics._point(soft, "pos", "setup")
    assert point["nx"] == 1.0 and point["clamped"] is True


def test_profile_endpoint_exposes_bounds_even_without_operator_points(monkeypatch):
    import backend.main as main

    index = _index("79")
    monkeypatch.setattr(main, "_index", lambda: index)
    monkeypatch.setattr(analytics, "load_summaries", lambda _idx, _selected: {SERIES_ID: _summary("79")})

    async def request_profile():
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
            return await client.get("/api/profile", params={"team_id": "79", "map_name": "summit"})

    response = asyncio.run(request_profile())
    assert response.status_code == 200
    profile = response.json()
    assert profile["map_bounds"] == BOUNDS
    assert profile["maps"]["summit"]["bounds"] == BOUNDS
    assert profile["maps"]["summit"]["hotspots"] == []


@pytest.mark.parametrize(
    "team_id,self_scout",
    [("79", False), ("3429", False), ("999", True)],
)
def test_cloud9_and_explicit_self_scout_use_predictability_warnings(monkeypatch, team_id, self_scout):
    index = _index(team_id)
    monkeypatch.setattr(analytics, "load_summaries", lambda _idx, _selected: {})

    profile = analytics.build_profile(index, ProfileQuery(team_id=team_id, self_scout=self_scout))

    assert profile["mode"] == "self_scout"
    assert profile["insights"]
    assert all(insight["type"] == "Predictability Warning" for insight in profile["insights"])
