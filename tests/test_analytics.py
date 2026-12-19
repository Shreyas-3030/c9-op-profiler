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


def _hotspot_point(round_key: tuple, kind: str = "setup") -> dict:
    return {
        "nx": 0.5, "ny": 0.5, "x": 5000, "y": 5000, "round_key": round_key,
        "map": "summit", "window": "0-20s", "kind": kind, "player_name": "Synthetic Player",
        "agent": "jett", "side": "defender", "classification": "Passive",
    }


def test_map_hotspots_use_freeze_end_operator_rounds_as_denominator(monkeypatch):
    acc = analytics._Acc(_index("79"), ProfileQuery(team_id="79"))
    op_round = ("series", "game", 1)
    pickup_round = ("series", "game", 2)
    points = [_hotspot_point(op_round), _hotspot_point(pickup_round, kind="ability")]
    acc.timeline = [{"map": "summit"}]
    acc.loadouts = [{"map": "summit", "round_key": op_round}]
    monkeypatch.setattr(analytics, "_holder_points", lambda _acc, _window: points)

    map_data = analytics._maps(acc)["summit"]

    assert map_data["op_rounds"] == 1
    assert len(map_data["holder_points"]) == 2
    assert sum(map(sum, map_data["heatmap"]["cells"])) == 2
    hotspot = map_data["hotspots"][0]
    assert hotspot["round_share"]["d"] == map_data["op_rounds"]
    assert hotspot["rounds"] == hotspot["points"] == 1
    assert hotspot["round_share"]["pct"] <= 100


def test_map_with_only_pickup_points_has_no_hotspots(monkeypatch):
    acc = analytics._Acc(_index("79"), ProfileQuery(team_id="79"))
    pickup_point = _hotspot_point(("series", "game", 2), kind="ability")
    monkeypatch.setattr(analytics, "_holder_points", lambda _acc, _window: [pickup_point])

    map_data = analytics._maps(acc)["summit"]

    assert map_data["op_rounds"] == 0
    assert len(map_data["holder_points"]) == 1
    assert map_data["hotspots"] == []


@pytest.mark.parametrize("self_scout", [False, True])
def test_hotspot_insight_title_cases_map_name_in_finding_and_recommendation(self_scout):
    share = analytics.frac(2, 2, "Operator/Odin rounds on this map")
    hotspot = {
        "rounds": 2, "round_share": share, "dominant_window": "0-20s", "sides": {"defender": 2},
        "players": {"Synthetic Player": 2}, "callout": {"name": "A Main"}, "points": 2, "zone": "E5",
    }
    sample = {"op_rounds": 2, "total_rounds": 2, "op_round_rate": analytics.frac(2, 2)}
    econ = {
        "carriers_by_player": [], "saved_vs_bought": {"saved_or_carried": analytics.frac(0, 0)},
        "possession_shifts": {"of": 0, "count": 0},
        "round_win_rate_with_op": analytics.frac(0, 0), "round_win_rate_without_op": analytics.frac(0, 0),
    }
    windows = {window: {"engagement_share": analytics.frac(0, 0)} for window in analytics.P.WINDOWS}
    aggr = {"aggressive": analytics.frac(0, 0), "passive": analytics.frac(0, 0)}

    insight = analytics._insights(
        ProfileQuery(team_id="999", self_scout=self_scout), "Synthetic Team", sample, econ, windows, aggr,
        {"corrode": {"hotspots": [hotspot]}},
    )[0]

    assert "on Corrode" in insight["finding"]
    assert "on Corrode" in insight["recommendation"]
    assert "on corrode" not in insight["finding"]
    assert "on corrode" not in insight["recommendation"]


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


def _registry_callout(map_name: str, name: str) -> dict:
    from backend import minimap
    return next(c for c in minimap.meta(map_name)["callouts"] if c["name"] == name)


def test_minimap_transform_orientation_matches_official_artwork():
    """Riot's transform swaps axes (u from world y, v from world x). On the official
    Haven/Lotus minimaps defender spawn is left/top of attacker spawn and sites
    are on the image, so a mirrored or rotated transform would fail here."""
    from backend import minimap
    haven = minimap.meta("haven")
    du, _ = minimap.to_uv(haven, **{k: _registry_callout("haven", "Defender Spawn")[k] for k in ("x", "y")})
    au, _ = minimap.to_uv(haven, **{k: _registry_callout("haven", "Attacker Spawn")[k] for k in ("x", "y")})
    assert du < 0.3 < 0.7 < au
    lotus = minimap.meta("lotus")
    _, dv = minimap.to_uv(lotus, **{k: _registry_callout("lotus", "Defender Spawn")[k] for k in ("x", "y")})
    _, av = minimap.to_uv(lotus, **{k: _registry_callout("lotus", "Attacker Spawn")[k] for k in ("x", "y")})
    assert dv < 0.3 < 0.7 < av


def test_registered_map_hotspots_use_minimap_frame_and_nearest_callout():
    from backend import minimap
    c = _registry_callout("haven", "A Long")
    point = {
        "nx": 0.5, "ny": 0.5, "x": c["x"] + 120, "y": c["y"] - 80, "round_key": ("s", "g", 1),
        "window": "20-40s", "kind": "kill", "player_name": "P", "agent": "jett", "side": "defender",
        "classification": None, "map": "haven",
    }
    h = analytics._hotspots([point], denom_rounds=1, map_name="haven")[0]
    u, v = minimap.to_uv(minimap.meta("haven"), point["x"], point["y"])
    assert h["frame"] == "minimap"
    assert h["world"] == {"x": point["x"], "y": point["y"]}
    assert h["minimap"] == {"u": round(u, 4), "v": round(v, 4)}
    assert h["callout"]["name"] == "A Long" and h["callout"]["distance_m"] < 2
    assert h["cell"] == analytics.zone_label(int(u * 10), int(v * 10))
    zi, zj = ord(h["zone"][0]) - ord("A"), int(h["zone"][1:]) - 1
    assert abs(zi - int(u * 10)) <= 1 and abs(zj - int(v * 10)) <= 1   # cell lies in the zone's 3x3
    # legacy normalised fields are untouched
    assert h["centroid"] == {"x": 0.5, "y": 0.5} and h["sector"] == "Center"


def test_unregistered_map_falls_back_to_bounds_frame():
    point = {"nx": 0.15, "ny": 0.15, "x": 1, "y": 1, "round_key": ("s", "g", 1), "window": None,
             "kind": "setup", "player_name": "P", "agent": None, "side": "attacker", "classification": None}
    h = analytics._hotspots([point], denom_rounds=1, map_name="not-a-map")[0]
    assert h["frame"] == "bounds" and h["zone"] == "A1" and h["cell"] == "B2" and h["minimap"] is None and h["callout"] is None


def test_points_expose_raw_world_and_minimap_coordinates():
    rec = {"map": "lotus", "round": 3, "round_key": ("s", "g", 3), "series_id": "s", "game_id": "g",
           "pos": {"status": "ok", "nx": 0.48, "ny": 0.17, "x": 5443.6, "y": -3401.3}}
    p = analytics._point(rec, "pos", "setup")
    assert (p["x"], p["y"]) == (5443.6, -3401.3) and (p["nx"], p["ny"]) == (0.48, 0.17)
    assert 0 <= p["u"] <= 1 and 0 <= p["v"] <= 1
    assert analytics._point({**rec, "map": "nowhere"}, "pos", "setup")["u"] is None
