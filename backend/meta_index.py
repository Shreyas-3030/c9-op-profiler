"""Metadata index over the GRID ``meta/`` CSVs and ``val/series.csv``.

Only the small CSV index files are read here; no event feed is opened. All
teams, players and games are keyed by their GRID string IDs. Broadcast names
are kept for display only, because they can change between events and two
teams can share one (see the data README, "Team names").

A game is *valid* when ``meta/games.csv`` has ``title == "val"`` and
``session_valid == "True"`` for it. A series is valid when it is listed in
``val/series.csv`` and has at least one valid game. Only valid games are ever
handed to the parser, so invalid sessions and the invalidated series never
reach the analytics.

Data location: ``STL_DATA_DIR`` (default ``../stl-hackathon-2026-grid-starter``;
a relative path resolves against this project's root).
"""

from __future__ import annotations

import csv
import os
from collections import defaultdict
from dataclasses import dataclass, field
from functools import lru_cache
from pathlib import Path

PROJECT_ROOT = Path(__file__).resolve().parents[1]
TITLE = "val"

CLOUD9_TEAM_ID = "79"
CLOUD9_GC_TEAM_ID = "3429"
CLOUD9_TEAM_IDS: dict[str, str] = {CLOUD9_TEAM_ID: "Cloud9", CLOUD9_GC_TEAM_ID: "Cloud9 GC"}


def data_dir() -> Path:
    p = Path(os.environ.get("STL_DATA_DIR", "../stl-hackathon-2026-grid-starter")).expanduser()
    return p if p.is_absolute() else (PROJECT_ROOT / p).resolve()


def _read_csv(path: Path) -> list[dict[str, str]]:
    with open(path, newline="", encoding="utf-8") as f:
        return list(csv.DictReader(f))


@dataclass(frozen=True)
class Game:
    series_id: str
    game_id: str
    game_number: int
    map: str
    patch: str
    started_at: str
    team_ids: tuple[str, str]
    team_names: tuple[str, str]
    team_sides: tuple[str, str]  # starting side per team
    team_scores: tuple[int, int]
    winner_team_id: str
    session: str


@dataclass
class Series:
    series_id: str
    event: str
    stage: str
    scheduled_start: str
    teams_label: str
    file: str
    games: list[Game] = field(default_factory=list)

    @property
    def team_ids(self) -> set[str]:
        return {t for g in self.games for t in g.team_ids}

    @property
    def started_at(self) -> str:
        return min((g.started_at for g in self.games), default=self.scheduled_start)


@dataclass
class MetaIndex:
    root: Path
    teams: dict[str, dict[str, str]]          # team_id -> teams.csv row
    players: dict[str, dict[str, str]]        # player_id -> players.csv row
    agents: dict[str, dict[str, str]]         # character_id -> characters.csv row
    series: dict[str, Series]                 # valid series only
    # (game_id, team_id) -> {player_id: agent_id}
    rosters: dict[tuple[str, str], dict[str, str]]

    # ------------------------------------------------------------------ lookups
    def valid_game_ids(self, series_id: str) -> set[str]:
        s = self.series.get(series_id)
        return {g.game_id for g in s.games} if s else set()

    def game(self, game_id: str) -> Game | None:
        for s in self.series.values():
            for g in s.games:
                if g.game_id == game_id:
                    return g
        return None

    def feed_path(self, series_id: str) -> Path:
        return self.root / self.series[series_id].file

    def team_name(self, team_id: str) -> str:
        return (self.teams.get(team_id) or {}).get("name") or CLOUD9_TEAM_IDS.get(team_id) or team_id

    def player_name(self, player_id: str) -> str:
        return (self.players.get(player_id) or {}).get("name") or player_id

    # ------------------------------------------------------------------ filters
    def _game_matches(self, g: Game, team_id: str | None, map_name: str | None, patch: str | None,
                      player_id: str | None, agent: str | None) -> bool:
        if team_id and team_id not in g.team_ids:
            return False
        if map_name and g.map.lower() != map_name.lower():
            return False
        if patch and g.patch != patch:
            return False
        if player_id or agent:
            teams = [team_id] if team_id else list(g.team_ids)
            hit = False
            for t in teams:
                roster = self.rosters.get((g.game_id, t), {})
                if player_id and player_id not in roster:
                    continue
                if agent:
                    a = agent.lower()
                    if player_id and roster.get(player_id) != a:
                        continue
                    if not player_id and a not in roster.values():
                        continue
                hit = True
                break
            if not hit:
                return False
        return True

    def find_series(self, team_id: str | None = None, map_name: str | None = None, patch: str | None = None,
                    player_id: str | None = None, agent: str | None = None,
                    limit: int | None = None) -> list[tuple[str, list[str]]]:
        """Valid series matching every given filter, newest first.

        Returns ``[(series_id, [matching valid game ids…]), …]``. A series is
        included when at least one of its valid games matches all filters.
        """
        out = []
        for s in sorted(self.series.values(), key=lambda s: s.started_at, reverse=True):
            games = [g.game_id for g in sorted(s.games, key=lambda g: g.game_number)
                     if self._game_matches(g, team_id, map_name, patch, player_id, agent)]
            if games:
                out.append((s.series_id, games))
            if limit and len(out) >= limit:
                break
        return out

    def list_teams(self) -> list[dict]:
        counts: dict[str, int] = defaultdict(int)
        for s in self.series.values():
            for t in s.team_ids:
                counts[t] += 1
        rows = []
        for tid, n in counts.items():
            rows.append({
                "team_id": tid,
                "name": self.team_name(tid),
                "other_names": [x.strip() for x in (self.teams.get(tid, {}).get("other_names") or "").split(";")
                                if x.strip()],
                "valid_series": n,
                "is_cloud9": tid in CLOUD9_TEAM_IDS,
            })
        rows.sort(key=lambda r: (not r["is_cloud9"], r["team_id"] != CLOUD9_TEAM_ID, r["name"].lower()))
        return rows

    def list_maps(self, team_id: str | None = None) -> list[str]:
        return sorted({g.map for s in self.series.values() for g in s.games
                       if not team_id or team_id in g.team_ids})

    def list_patches(self, team_id: str | None = None) -> list[str]:
        def key(p: str):
            try:
                return tuple(int(x) for x in p.split("."))
            except ValueError:
                return (999,)
        return sorted({g.patch for s in self.series.values() for g in s.games
                       if g.patch and (not team_id or team_id in g.team_ids)}, key=key)

    def list_agents(self, team_id: str | None = None) -> list[dict]:
        used: dict[str, int] = defaultdict(int)
        for (gid, tid), roster in self.rosters.items():
            if team_id and tid != team_id:
                continue
            for a in roster.values():
                used[a] += 1
        return [{"agent_id": a, "name": (self.agents.get(a) or {}).get("name", a), "games": n}
                for a, n in sorted(used.items())]

    def list_players(self, team_id: str | None = None) -> list[dict]:
        seen: dict[str, dict] = {}
        for (gid, tid), roster in self.rosters.items():
            if team_id and tid != team_id:
                continue
            for pid in roster:
                rec = seen.setdefault(pid, {"player_id": pid, "name": self.player_name(pid),
                                            "team_ids": set(), "games": 0})
                rec["team_ids"].add(tid)
                rec["games"] += 1
        out = []
        for rec in seen.values():
            rec["team_ids"] = sorted(rec["team_ids"])
            out.append(rec)
        return sorted(out, key=lambda r: r["name"].lower())


@lru_cache(maxsize=4)
def load_index(root: str | None = None) -> MetaIndex:
    base = Path(root) if root else data_dir()
    meta = base / "meta"
    if not (base / "val" / "series.csv").is_file():
        raise FileNotFoundError(f"STL data not found at {base} (set STL_DATA_DIR)")

    teams = {r["team_id"]: r for r in _read_csv(meta / "teams.csv") if r["title"] == TITLE}
    players = {r["player_id"]: r for r in _read_csv(meta / "players.csv") if r["title"] == TITLE}
    agents = {r["character_id"]: r for r in _read_csv(meta / "characters.csv") if r["title"] == TITLE}

    series_rows = {r["series_id"]: r for r in _read_csv(base / "val" / "series.csv")}
    games_by_series: dict[str, list[Game]] = defaultdict(list)
    valid_game_ids: set[str] = set()
    for r in _read_csv(meta / "games.csv"):
        if r["title"] != TITLE or r["session_valid"] != "True" or r["series_id"] not in series_rows:
            continue
        g = Game(
            series_id=r["series_id"], game_id=r["game_id"], game_number=int(r["game_number"] or 0),
            map=r["map"].lower(), patch=r["patch"], started_at=r["started_at"],
            team_ids=(r["team1_id"], r["team2_id"]), team_names=(r["team1_name"], r["team2_name"]),
            team_sides=(r["team1_side"], r["team2_side"]),
            team_scores=(int(r["team1_score"] or 0), int(r["team2_score"] or 0)),
            winner_team_id=r["winner_team_id"], session=r["session"],
        )
        games_by_series[g.series_id].append(g)
        valid_game_ids.add(g.game_id)

    series: dict[str, Series] = {}
    for sid, games in games_by_series.items():
        row = series_rows[sid]
        series[sid] = Series(series_id=sid, event=row["event"], stage=row["stage"],
                             scheduled_start=row["scheduled_start"], teams_label=row["teams"],
                             file=row["file"], games=sorted(games, key=lambda g: g.game_number))

    rosters: dict[tuple[str, str], dict[str, str]] = defaultdict(dict)
    for r in _read_csv(meta / "rosters.csv"):
        if r["title"] != TITLE or r["game_id"] not in valid_game_ids:
            continue
        rosters[(r["game_id"], r["team_id"])][r["player_id"]] = (r["character_id"] or "").lower()

    return MetaIndex(root=base, teams=teams, players=players, agents=agents, series=series,
                     rosters=dict(rosters))


def cloud9_quick_select(idx: MetaIndex) -> list[dict]:
    return [{"team_id": tid, "name": idx.team_name(tid),
             "valid_series": sum(1 for s in idx.series.values() if tid in s.team_ids)}
            for tid in CLOUD9_TEAM_IDS]
