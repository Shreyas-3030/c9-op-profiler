import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api, ApiError, isAbort } from "../lib/api";
import { CLOUD9_IDS, CLOUD9_VCT_ID } from "../lib/format";
import type {
  FiltersResponse,
  HealthResponse,
  ProfileParams,
  ProfileResponse,
  SideFilter,
  TimeWindowFilter,
  WeaponFilter,
} from "../types/api";

export interface FilterState {
  teamId: string;
  mapName: string;
  playerId: string;
  agent: string;
  side: SideFilter;
  weapon: WeaponFilter;
  patch: string;
  timeWindow: TimeWindowFilter;
  maxSeries: number;
  /** Manual opt-in for non-Cloud9 teams. Cloud9 teams are always self-scouted by the backend. */
  selfScoutManual: boolean;
}

export const DEFAULT_FILTERS: FilterState = {
  teamId: CLOUD9_VCT_ID,
  mapName: "",
  playerId: "",
  agent: "",
  side: "all",
  weapon: "both",
  patch: "",
  timeWindow: "all",
  maxSeries: 10,
  selfScoutManual: false,
};

export function isSelfScout(f: FilterState): boolean {
  return CLOUD9_IDS.has(f.teamId) || f.selfScoutManual;
}

function toParams(f: FilterState): ProfileParams {
  return {
    team_id: f.teamId || undefined,
    map_name: f.mapName || undefined,
    player_id: f.playerId || undefined,
    agent: f.agent || undefined,
    side: f.side,
    weapon: f.weapon,
    patch: f.patch || undefined,
    time_window: f.timeWindow,
    max_series: f.maxSeries,
    self_scout: isSelfScout(f),
  };
}

const msg = (e: unknown) => (e instanceof ApiError || e instanceof Error ? e.message : String(e));

export function useDashboard() {
  const [filters, setFilters] = useState<FilterState>(DEFAULT_FILTERS);
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [allTeams, setAllTeams] = useState<FiltersResponse | null>(null);
  const [teamFilters, setTeamFilters] = useState<FiltersResponse | null>(null);
  const [profile, setProfile] = useState<ProfileResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadingSince, setLoadingSince] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [bootError, setBootError] = useState<string | null>(null);
  const [reloadTick, setReloadTick] = useState(0);

  const refreshHealth = useCallback(() => {
    api.health().then(setHealth).catch(() => setHealth(null));
  }, []);

  // boot: health + global team list
  useEffect(() => {
    const ac = new AbortController();
    api.health(ac.signal).then(setHealth).catch((e) => !isAbort(e) && setBootError(msg(e)));
    api
      .filters(undefined, ac.signal)
      .then(setAllTeams)
      .catch((e) => !isAbort(e) && setBootError(msg(e)));
    return () => ac.abort();
  }, [reloadTick]);

  // team-scoped option lists (maps, patches, agents, players)
  useEffect(() => {
    if (!filters.teamId) return;
    const ac = new AbortController();
    api
      .filters(filters.teamId, ac.signal)
      .then((f) => {
        setTeamFilters(f);
        // drop selections that the new team cannot satisfy
        setFilters((cur) => ({
          ...cur,
          mapName: f.maps.includes(cur.mapName) ? cur.mapName : "",
          patch: f.patches.includes(cur.patch) ? cur.patch : "",
          agent: f.agents.some((a) => a.agent_id === cur.agent) ? cur.agent : "",
          playerId: f.players.some((p) => p.player_id === cur.playerId) ? cur.playerId : "",
        }));
      })
      .catch((e) => !isAbort(e) && setError(msg(e)));
    return () => ac.abort();
  }, [filters.teamId, reloadTick]);

  // profile (debounced, cancels stale requests)
  const params = useMemo(() => toParams(filters), [filters]);
  const paramKey = JSON.stringify(params);
  const reqId = useRef(0);
  useEffect(() => {
    const ac = new AbortController();
    const id = ++reqId.current;
    const t = window.setTimeout(() => {
      setLoading(true);
      setLoadingSince(Date.now());
      setError(null);
      api
        .profile(JSON.parse(paramKey) as ProfileParams, ac.signal)
        .then((p) => {
          if (id !== reqId.current) return;
          setProfile(p);
          refreshHealth();
        })
        .catch((e) => {
          if (isAbort(e) || id !== reqId.current) return;
          setError(msg(e));
        })
        .finally(() => {
          if (id === reqId.current) {
            setLoading(false);
            setLoadingSince(null);
          }
        });
    }, 250);
    return () => {
      window.clearTimeout(t);
      ac.abort();
    };
  }, [paramKey, reloadTick, refreshHealth]);

  const update = useCallback(<K extends keyof FilterState>(key: K, value: FilterState[K]) => {
    setFilters((cur) => ({ ...cur, [key]: value }));
  }, []);

  const selectTeam = useCallback((teamId: string) => {
    setFilters((cur) => ({ ...cur, teamId, playerId: "", agent: "" }));
  }, []);

  const reset = useCallback(() => setFilters((cur) => ({ ...DEFAULT_FILTERS, teamId: cur.teamId })), []);
  const retry = useCallback(() => {
    setBootError(null);
    setReloadTick((n) => n + 1);
  }, []);

  return {
    filters,
    update,
    selectTeam,
    reset,
    retry,
    health,
    teams: allTeams?.teams ?? [],
    quickSelect: allTeams?.cloud9.quick_select ?? [],
    options: teamFilters,
    profile,
    loading,
    loadingSince,
    error,
    bootError,
    selfScout: isSelfScout(filters),
  };
}

export type Dashboard = ReturnType<typeof useDashboard>;
