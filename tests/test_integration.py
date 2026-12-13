"""Integration tests against the local GRID clone. Skipped when STL_DATA_DIR is absent.

Expected values come from docs/SCHEMA_NOTES.md (verified independently).
"""

from __future__ import annotations

import pytest

from backend.meta_index import data_dir, load_index

pytestmark = pytest.mark.skipif(not (data_dir() / "val" / "series.csv").is_file(),
                                reason="GRID data not available (set STL_DATA_DIR)")


@pytest.fixture(scope="module")
def idx():
    return load_index()


def test_meta_index_cloud9(idx):
    teams = idx.list_teams()
    assert [t["team_id"] for t in teams[:2]] == ["79", "3429"]
    assert len(idx.find_series(team_id="79")) == 19
    assert len(idx.find_series(team_id="3429")) == 9
    assert "2855902" not in idx.series  # invalidated series has no valid games


def test_parser_2843069_matches_schema_notes(idx):
    from backend.parser import load_or_parse
    s = load_or_parse("2843069", idx.feed_path("2843069"), idx.valid_game_ids("2843069"))
    kills = {"operator": 0, "odin": 0}
    for g in s["games"]:
        for r in g["rounds"]:
            for e in r["events"]:
                if e["kind"] == "kill":
                    kills[e["weapon"]] += 1
    assert kills == {"operator": 3, "odin": 25}
    assert [g["map"] for g in s["games"]] == ["haven", "corrode", "lotus"]
    assert s["qc"]["clock_mismatches"] == 0


def test_parser_drops_rolled_back_game(idx):
    from backend.parser import load_or_parse
    s = load_or_parse("2775953", idx.feed_path("2775953"), idx.valid_game_ids("2775953"))
    assert len(s["rolled_back_game_ids"]) == 1
    assert {g["game_id"] for g in s["games"]} == idx.valid_game_ids("2775953")
    assert s["rolled_back_game_ids"][0] not in {g["game_id"] for g in s["games"]}


def test_api_endpoints():
    from fastapi.testclient import TestClient
    from backend.main import app
    c = TestClient(app)
    assert c.get("/api/health").json()["status"] == "ok"
    f = c.get("/api/filters").json()
    assert f["cloud9"]["team_ids"] == ["79", "3429"]
    r = c.get("/api/profile", params={"team_id": "79", "max_series": 2})
    assert r.status_code == 200
    body = r.json()
    assert body["mode"] == "self_scout"
    assert body["sample"]["total_series"] == 2
    assert all(i["type"] == "Predictability Warning" for i in body["insights"])
    assert c.get("/api/profile", params={"weapon": "awp"}).status_code == 422
