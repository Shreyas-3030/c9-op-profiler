"""Parser unit tests on synthetic envelopes (no GRID data is stored in this repo)."""

from __future__ import annotations

from datetime import datetime, timedelta, timezone

import pytest

from backend import parser as P

BOUNDS = {"min": {"x": 0.0, "y": 0.0}, "max": {"x": 10000.0, "y": 10000.0}}
SUMMIT_BOUNDS = {"min": {"x": 300.0, "y": -50.0}, "max": {"x": 12700.0, "y": 10250.0}}
T0 = datetime(2025, 1, 1, tzinfo=timezone.utc)
A, B = "100", "200"  # team ids


# ------------------------------------------------------------------ pure helpers
@pytest.mark.parametrize("elapsed,window", [(0, "0-20s"), (19.999, "0-20s"), (20, "20-40s"), (39.9, "20-40s"),
                                            (40, "40s+"), (120, "40s+"), (-0.1, None), (None, None)])
def test_time_window(elapsed, window):
    assert P.time_window(elapsed) == window


def test_position_checks():
    assert P.check_position({"x": 5000, "y": 5000}, BOUNDS) == "ok"
    assert P.check_position({"x": 12000, "y": 5000}, BOUNDS) == "soft_oob"     # within 25% margin
    assert P.check_position({"x": -50910, "y": 5000}, BOUNDS) == "invalid"     # summit-style outlier
    assert P.check_position(None, BOUNDS) == "missing"
    rec = P.position_record({"x": 12000, "y": 5000}, BOUNDS)
    assert rec["nx"] == 1.0 and rec["clamped"] is True and rec["x"] == 12000
    assert "nx" not in P.position_record({"x": -50910, "y": 5000}, BOUNDS)


def test_classify_setup():
    assert P.classify_setup(None, 5) == P.UNCLASSIFIED
    assert P.classify_setup(0.55, None) == P.AGGRESSIVE
    assert P.classify_setup(0.42, 10.0) == P.AGGRESSIVE   # early contact, moderately forward
    assert P.classify_setup(0.42, 30.0) == P.PASSIVE
    assert P.classify_setup(0.30, 5.0) == P.PASSIVE
    assert P.forward_ratio({"x": 0, "y": 0}, (0, 0), (10, 0)) == 0.0


# ------------------------------------------------------------------ synthetic feed
class Feed:
    def __init__(self):
        self.t = T0
        self.envs: list[dict] = []
        self.game = None
        self.map = "testmap"
        self.bounds = BOUNDS
        self.sequence_number = 0

    def at(self, seconds: float):
        self.t = self.t + timedelta(seconds=seconds)
        return self

    def emit(self, *events: dict):
        if any(event.get("type") == "grid-started-feed" for event in events):
            self.sequence_number = 0
        self.sequence_number += 1
        self.envs.append({"occurredAt": self.t.isoformat().replace("+00:00", "Z"),
                          "sequenceNumber": self.sequence_number, "events": list(events)})

    def full(self, players: dict, sides: dict, segments=None) -> dict:
        teams = []
        for tid in (A, B):
            teams.append({"id": tid, "name": f"T{tid}", "side": sides[tid], "players": [
                {"id": pid, "name": f"p{pid}", "character": {"id": f"agent{pid}"},
                 "alive": p.get("alive", True), "position": p.get("pos", {"x": 1000, "y": 1000}),
                 "inventory": {"items": [{"id": w} for w in p.get("items", [])]}}
                for pid, p in players.items() if p["team"] == tid]})
        g = {"id": self.game, "map": {"name": self.map, "bounds": self.bounds}, "teams": teams,
             "segments": segments or []}
        return {"games": [g]}

    def ev(self, type_: str, full=None, actor=None, target=None) -> dict:
        e = {"type": type_, "actor": actor or {}, "target": target or {}}
        if full is not None:
            e["includesFullState"] = True
            e["seriesState"] = full
        return e


def player_role(pid, team, side, pos, delta=None):
    return {"type": "player", "id": pid, "state": {"id": pid, "teamId": team, "side": side,
                                                    "game": {"position": pos}}, "stateDelta": delta or {}}


def make_round(f: Feed, n: int, players: dict, sides: dict, live_events=(), winner=A,
               end_players: dict | None = None):
    f.emit(f.ev("game-started-round", f.full(players, sides), target={"id": f"round-{n}",
                                                                      "stateDelta": {"sequenceNumber": n}}))
    f.at(1).emit(f.ev("round-started-freezetime", f.full(players, sides), actor={"id": f"round-{n}"}))
    f.at(28).emit(f.ev("round-ended-freezetime", f.full(players, sides), actor={"id": f"round-{n}"}))
    fe = f.t
    for dt, e in live_events:
        f.t = fe + timedelta(seconds=dt)
        f.emit(e)
    f.t = fe + timedelta(seconds=90)
    seg = [{"id": f"round-{n}", "teams": [{"id": winner, "won": True, "winType": "eliminated"},
                                          {"id": B if winner == A else A, "won": False}]}]
    f.emit(f.ev("game-ended-round", f.full(end_players or players, sides, seg), target={"id": f"round-{n}"}))
    f.at(5)
    return fe


def base_players():
    return {
        "1": {"team": A, "items": ["operator"], "pos": {"x": 8000, "y": 5000}},  # defender spawn side
        "2": {"team": A, "items": ["vandal"], "pos": {"x": 8000, "y": 5200}},
        "3": {"team": B, "items": ["phantom"], "pos": {"x": 2000, "y": 5000}},  # attacker spawn side
        "4": {"team": B, "items": ["phantom"], "pos": {"x": 2000, "y": 5200}},
    }


def run(f: Feed, valid=None) -> dict:
    p = P.SeriesParser("s1", valid)
    for env in f.envs:
        p.feed(env)
    return p.summary()


def start_game(f: Feed, gid: str, map_name: str = "testmap", bounds: dict = BOUNDS):
    f.game = gid
    f.map, f.bounds = map_name, bounds
    f.emit(f.ev("series-started-game", {"games": [{"id": gid, "map": {"name": map_name, "bounds": bounds}}]},
                target={"id": gid}))


def test_round_timing_windows_and_weapon_usage(monkeypatch):
    monkeypatch.setattr(P, "SPAWN_MIN_SAMPLES", 1)
    f = Feed()
    f.emit({"type": "grid-started-feed", "includesFullState": True})
    start_game(f, "g1")
    sides = {A: "defender", B: "attacker"}
    pl = base_players()
    kill = f.ev("player-killed-player",
                actor=player_role("1", A, "defender", {"x": 5000, "y": 5000},
                                  {"round": {"weaponKills": {"operator": 1}}}),
                target=player_role("3", B, "attacker", {"x": 3000, "y": 5000}))
    dmg = f.ev("player-damaged-player",
               actor=player_role("1", A, "defender", {"x": 5100, "y": 5000},
                                 {"round": {"damageDealtSources": [{"source": {"name": "operator"}}]}}),
               target=player_role("4", B, "attacker", {"x": 3000, "y": 5100}))
    ability = f.ev("player-used-ability", actor=player_role("1", A, "defender", {"x": 5100, "y": 5000}),
                   target={"type": "ability", "id": "flash"})
    make_round(f, 1, pl, sides, live_events=[(5, ability), (12.5, kill), (45, dmg)])
    # an event after game-ended-round must be ignored
    f.at(1).emit(f.ev("player-killed-player",
                      actor=player_role("1", A, "defender", {"x": 1, "y": 1},
                                        {"round": {"weaponKills": {"operator": 1}}}),
                      target=player_role("4", B, "attacker", {"x": 1, "y": 1})))
    s = run(f)
    g = s["games"][0]
    r = g["rounds"][0]
    kinds = {(e["kind"], e["window"]) for e in r["events"]}
    assert kinds == {("ability", "0-20s"), ("kill", "0-20s"), ("damage", "40s+")}
    k = next(e for e in r["events"] if e["kind"] == "kill")
    assert k["elapsed"] == 12.5 and k["pos"]["nx"] == 0.5 and k["target_pos"]["nx"] == 0.3
    assert s["qc"]["tracked_events_post_round_dropped"] == 1
    assert r["loadouts"][0]["acquisition"] == "bought"
    st = r["setups"][0]
    # first contact at x=5000: d_def=3000, d_att=3000 -> ratio 0.5 -> Aggressive Forward
    assert st["basis"] == "first_contact" and st["forward_ratio"] == pytest.approx(0.5, abs=0.01)
    assert st["classification"] == P.AGGRESSIVE


def test_saved_teammate_drop_and_rollback():
    f = Feed()
    f.emit({"type": "grid-started-feed", "includesFullState": True})
    # a game that is rolled back must vanish completely
    start_game(f, "bad")
    make_round(f, 1, base_players(), {A: "defender", B: "attacker"})
    f.emit(f.ev("series-!started-game", target={"id": "bad"}))
    start_game(f, "g2")
    sides = {A: "defender", B: "attacker"}
    pl = base_players()
    make_round(f, 1, pl, sides)                       # player 1 buys, survives
    make_round(f, 2, pl, sides)                       # carried over -> saved
    # round 3: player 1 still has it at freeze start, but player 2 has it at freeze end -> teammate_drop
    pl3 = base_players()
    pl3["1"]["items"], pl3["2"]["items"] = ["vandal"], ["operator"]
    f.emit(f.ev("game-started-round", f.full(pl, sides), target={"id": "round-3", "stateDelta": {"sequenceNumber": 3}}))
    f.at(1).emit(f.ev("round-started-freezetime", f.full(pl, sides), actor={"id": "round-3"}))
    f.at(28).emit(f.ev("round-ended-freezetime", f.full(pl3, sides), actor={"id": "round-3"}))
    f.at(60).emit(f.ev("game-ended-round", f.full(pl3, sides), target={"id": "round-3"}))
    s = run(f)
    assert s["rolled_back_game_ids"] == ["bad"]
    assert [g["game_id"] for g in s["games"]] == ["g2"]
    acq = [r["loadouts"][0]["acquisition"] for r in s["games"][0]["rounds"]]
    assert acq == ["bought", "saved", "teammate_drop"]


def test_dead_holder_is_not_saved_and_new_session_resets():
    f = Feed()
    f.emit({"type": "grid-started-feed", "includesFullState": True})
    start_game(f, "g1")
    sides = {A: "defender", B: "attacker"}
    pl = base_players()
    dead = base_players()
    dead["1"]["alive"] = False
    make_round(f, 1, pl, sides, end_players=dead)
    make_round(f, 2, pl, sides)
    # second session: a game id not in the allowlist is dropped
    f.emit({"type": "grid-started-feed", "includesFullState": True})
    start_game(f, "g-invalid")
    make_round(f, 1, pl, sides)
    s = run(f, valid={"g1"})
    assert [g["game_id"] for g in s["games"]] == ["g1"]
    assert [r["loadouts"][0]["acquisition"] for r in s["games"][0]["rounds"]] == ["bought", "bought"]
    assert s["qc"]["sessions"] == 2


def test_two_feed_sessions_restart_sequence_without_state_leakage():
    f = Feed()
    sides = {A: "defender", B: "attacker"}
    players = base_players()
    f.emit({"type": "grid-started-feed", "includesFullState": True})
    start_game(f, "session-1-game")
    make_round(f, 1, players, sides)
    f.emit({"type": "grid-started-feed", "includesFullState": True})
    start_game(f, "session-2-game")
    make_round(f, 1, players, sides)

    summary = run(f, valid={"session-1-game", "session-2-game"})
    feed_starts = [env for env in f.envs if env["events"][0].get("type") == "grid-started-feed"]
    assert [env["sequenceNumber"] for env in feed_starts] == [1, 1]
    assert summary["qc"]["sessions"] == 2
    assert [(game["game_id"], game["session"]) for game in summary["games"]] == [
        ("session-1-game", 1), ("session-2-game", 2)]
    assert [[r["round"] for r in game["rounds"]] for game in summary["games"]] == [[1], [1]]
    assert [game["rounds"][0]["loadouts"][0]["acquisition"] for game in summary["games"]] == ["bought", "bought"]


def test_summit_position_outlier_is_counted_and_soft_overshoot_is_clamped():
    f = Feed()
    f.emit({"type": "grid-started-feed", "includesFullState": True})
    start_game(f, "summit-game", "summit", SUMMIT_BOUNDS)
    players = base_players()
    invalid = f.ev("player-used-ability", actor=player_role("1", A, "defender", {"x": -50910, "y": 5000}),
                   target={"type": "ability", "id": "flash"})
    overshoot = f.ev("player-used-ability", actor=player_role("1", A, "defender", {"x": 12800, "y": 5000}),
                     target={"type": "ability", "id": "smoke"})
    make_round(f, 1, players, {A: "defender", B: "attacker"}, live_events=[(5, invalid), (10, overshoot)])

    summary = run(f)
    events = summary["games"][0]["rounds"][0]["events"]
    invalid_pos = next(e["pos"] for e in events if e.get("ability") == "flash")
    clamped_pos = next(e["pos"] for e in events if e.get("ability") == "smoke")
    qc = summary["qc"]["positions"]["summit"]
    assert invalid_pos["status"] == "invalid" and "nx" not in invalid_pos
    assert clamped_pos["status"] == "soft_oob" and clamped_pos["nx"] == 1.0 and clamped_pos["clamped"] is True
    assert qc["invalid"] >= 1 and qc["soft_oob"] >= 1
