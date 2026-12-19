/**
 * Strict 1:1 TypeScript mirror of the FastAPI responses in
 * backend/main.py, backend/analytics.py and backend/meta_index.py.
 *
 * Keep in sync with the backend: every field name here is a key emitted by
 * the Python code. Nullable fields are typed `| null` where the backend can
 * emit `None`; optional fields (`?`) are keys the backend may omit.
 */

// ---------------------------------------------------------------------------
// Shared enums / literals
// ---------------------------------------------------------------------------

/** parser.TRACKED_WEAPONS */
export type TrackedWeapon = "operator" | "odin";
/** /api/profile `weapon` query values */
export type WeaponFilter = TrackedWeapon | "both";
/** /api/profile `side` query values */
export type SideFilter = "all" | "attack" | "defense";
/** parser.WINDOWS */
export type TimeWindow = "0-20s" | "20-40s" | "40s+";
/** /api/profile `time_window` query values */
export type TimeWindowFilter = "all" | TimeWindow;
/** GRID round side keys used inside profile payloads */
export type GridSide = "attacker" | "defender";
/** analytics.confidence() */
export type Confidence = "high" | "medium" | "low";
/** parser._infer_acquisition() outputs */
export type Acquisition = "bought" | "saved" | "teammate_drop" | "carried_pickup";
/** parser.AGGRESSIVE / PASSIVE / UNCLASSIFIED */
export type SetupClass = "Aggressive Forward" | "Passive / Anchor" | "Unclassified";
/** parser.check_position() statuses */
export type PositionStatus = "ok" | "soft_oob" | "invalid" | "missing" | "no_bounds";
/** Point kinds emitted by analytics._point() */
export type PointKind = "setup" | "kill" | "damage" | "ability" | "victim" | "holder_death";
/** analytics._spatial_sector() */
export type CompassSector =
  | "Center"
  | "North"
  | "South"
  | "East"
  | "West"
  | "North-East"
  | "North-West"
  | "South-East"
  | "South-West";
export type ProfileMode = "self_scout" | "opponent_scout";
export type InsightType = "Anti-Strat" | "Predictability Warning";

/** analytics.frac() */
export interface Frac {
  n: number;
  d: number;
  pct: number;
  text: string;
}

// ---------------------------------------------------------------------------
// GET /api/health
// ---------------------------------------------------------------------------

export interface HealthResponse {
  status: "ok" | "data_missing";
  data_dir_found: boolean;
  parser_version: number;
  cached_series: number;
  /** present only when data_dir_found is true */
  valid_series?: number;
}

// ---------------------------------------------------------------------------
// GET /api/filters
// ---------------------------------------------------------------------------

/** MetaIndex.list_teams() */
export interface TeamOption {
  team_id: string;
  name: string;
  other_names: string[];
  valid_series: number;
  is_cloud9: boolean;
}

/** MetaIndex.list_agents() */
export interface AgentOption {
  agent_id: string;
  name: string;
  games: number;
}

/** MetaIndex.list_players() */
export interface PlayerOption {
  player_id: string;
  name: string;
  team_ids: string[];
  games: number;
}

/** meta_index.cloud9_quick_select() */
export interface Cloud9QuickSelect {
  team_id: string;
  name: string;
  valid_series: number;
}

export interface FiltersResponse {
  teams: TeamOption[];
  maps: string[];
  patches: string[];
  agents: AgentOption[];
  players: PlayerOption[];
  weapons: WeaponFilter[];
  sides: SideFilter[];
  time_windows: TimeWindowFilter[];
  cloud9: {
    quick_select: Cloud9QuickSelect[];
    default_team_id: string;
    team_ids: string[];
  };
}

// ---------------------------------------------------------------------------
// GET /api/profile
// ---------------------------------------------------------------------------

export interface ProfileParams {
  team_id?: string;
  map_name?: string;
  player_id?: string;
  agent?: string;
  side?: SideFilter;
  weapon?: WeaponFilter;
  patch?: string;
  time_window?: TimeWindowFilter;
  /** 1..60, backend default 10 */
  max_series?: number;
  self_scout?: boolean;
}

/** analytics.ProfileQuery (asdict) */
export interface ProfileQuery {
  team_id: string;
  map_name: string | null;
  player_id: string | null;
  agent: string | null;
  side: SideFilter;
  weapon: WeaponFilter;
  patch: string | null;
  time_window: TimeWindowFilter;
  max_series: number;
  self_scout: boolean;
}

export interface ProfileTeam {
  team_id: string;
  name: string;
  is_cloud9: boolean;
}

/** analytics._sample() */
export interface Sample {
  total_series: number;
  total_games: number;
  total_rounds: number;
  op_rounds: number;
  defense_rounds: number;
  attack_rounds: number;
  defense_op_rounds: number;
  attack_op_rounds: number;
  op_round_rate: Frac;
  defense_op_rate: Frac;
  attack_op_rate: Frac;
  usage_rounds: Frac;
  pickup_only_rounds: number;
  confidence: Confidence;
}

/** analytics._economy() carriers_by_player[] */
export interface CarrierByPlayer {
  player_id: string;
  name: string;
  rounds: number;
  share: Frac;
  weapons: Partial<Record<TrackedWeapon, number>>;
  /** agent id ("?" when unknown) -> rounds */
  agents: Record<string, number>;
  acquisition: Partial<Record<Acquisition, number>>;
  op_kills: number;
  op_damage_events: number;
  holder_deaths: number;
}

export interface CarrierByAgent {
  agent: string;
  rounds: number;
  share: Frac;
}

/** analytics._economy() possession_timeline[] (round ref + primary carrier) */
export interface PossessionTimelineRow {
  series_id: string;
  game_id: string;
  map: string;
  round: number;
  side: GridSide;
  patch: string | null;
  started_at: string | null;
  game_number: number | null;
  player_id: string;
  player_name: string;
  agent: string | null;
  weapon: TrackedWeapon;
  acquisition: Acquisition;
  holders: number;
  won: boolean;
  op_kills: number;
  /** "player" | "agent" | "player+agent" | null */
  shift: string | null;
}

export interface CarrierRef {
  player_id: string;
  player_name: string;
  agent: string | null;
}

export interface PossessionShift {
  from: CarrierRef;
  to: CarrierRef;
  type: string;
  at: { series_id: string; game_id: string; map: string; round: number };
  cross_game: boolean;
}

export interface Economy {
  possession_rate: Frac;
  loadouts: number;
  acquisition: Record<Acquisition, Frac>;
  saved_vs_bought: { saved_or_carried: Frac; bought: Frac };
  weapon_split: Record<TrackedWeapon, Frac>;
  carriers_by_player: CarrierByPlayer[];
  carriers_by_agent: CarrierByAgent[];
  round_win_rate_with_op: Frac;
  round_win_rate_without_op: Frac;
  possession_timeline: PossessionTimelineRow[];
  possession_shifts: { count: number; of: number; shifts: PossessionShift[] };
}

/** analytics._point() with round_key stripped */
export interface MapPoint {
  /** 0..1 inside GRID map.bounds (clamped for soft outliers) */
  nx: number;
  ny: number;
  /** raw game-world centimetres */
  x: number;
  y: number;
  /** official minimap image space (u right, v down); null when the map has no registered minimap */
  u: number | null;
  v: number | null;
  kind: PointKind;
  map: string;
  window: TimeWindow | null;
  weapon: TrackedWeapon | null;
  player_id: string | null;
  player_name: string | null;
  agent: string | null;
  side: GridSide | null;
  round: number;
  series_id: string;
  game_id: string;
  elapsed: number | null;
  classification: SetupClass | null;
  clamped: boolean;
}

/** analytics._time_windows()[window] */
export interface TimeWindowStats {
  op_kills: number;
  op_damage_events: number;
  holder_ability_casts: number;
  holder_deaths: number;
  rounds_with_engagement: Frac;
  defense_setups: { aggressive: number; passive: number; unclassified: number };
  points: MapPoint[];
  kill_share: Frac;
  engagement_share: Frac;
}

/** analytics._aggression() */
export interface Aggression {
  defense_setups: number;
  aggressive: Frac;
  passive: Frac;
  unclassified: number;
  early_contact: Frac;
  mean_forward_ratio: number | null;
  by_player: { player_id: string; name: string; aggressive: number; passive: number; unclassified: number }[];
  heuristic: { forward_ratio: string; anchor: string; aggressive_if: string; otherwise: string };
}

/** GRID map.bounds (raw centimetres) */
export interface MapBounds {
  min: { x: number; y: number };
  max: { x: number; y: number };
}

/** minimap.nearest_callout() */
export interface HotspotCallout {
  name: string;
  region: string;
  super_region: string;
  distance_m: number;
}

/** analytics._hotspots()[] */
export interface Hotspot {
  /** 10x10 lattice id of the winning 3x3 neighbourhood centre (legacy id) */
  zone: string;
  /** lattice cell under the centroid, in the hotspot's frame */
  cell: string;
  /** "minimap": lattice over the official minimap (col = u, row 1 = top); "bounds": over GRID map.bounds (col = x, row 1 = South) */
  frame: "minimap" | "bounds";
  /** raw world centroid (cm) */
  world: { x: number; y: number };
  /** centroid in minimap image space */
  minimap: { u: number; v: number } | null;
  callout: HotspotCallout | null;
  center: { nx: number; ny: number; x: number; y: number };
  /** normalised centroid (0..1) */
  centroid: { x: number; y: number };
  sector: CompassSector;
  /** 3x3 lattice neighbourhood in the hotspot's own frame (nx/ny for "bounds", u/v for "minimap") */
  extent: { nx0: number; nx1: number; ny0: number; ny1: number };
  rounds: number;
  points: number;
  round_share: Frac;
  kinds: Partial<Record<PointKind, number>>;
  windows: Partial<Record<TimeWindow, number>>;
  dominant_window: TimeWindow | null;
  players: Record<string, number>;
  agents: Record<string, number>;
  sides: Partial<Record<GridSide, number>>;
  setup_classes: Partial<Record<SetupClass, number>>;
}

/** analytics._maps()[map] */
export interface MapProfile {
  bounds: MapBounds | null;
  op_rounds: number;
  position_qc: Partial<Record<PositionStatus, number>>;
  heatmap: {
    grid: number;
    /** cells[row = y][col = x], y = 0 at bounds.min.y */
    cells: number[][];
    orientation: string;
  };
  holder_points: MapPoint[];
  victim_points: MapPoint[];
  holder_death_points: MapPoint[];
  hotspots: Hotspot[];
}

/** analytics._insights()[] */
export interface Insight {
  id: string;
  priority: number;
  confidence: Confidence;
  type: InsightType;
  title: string;
  finding: string;
  recommendation: string;
  evidence: Frac[];
}

export interface SeriesGame {
  series_id: string;
  game_id: string;
  map: string;
  patch: string | null;
  game_number: number | null;
  started_at: string | null;
  opponent_id: string | null;
  opponent: string | null;
  score: { team: number; opponent: number } | null;
}

export interface SeriesRow {
  series_id: string;
  event: string;
  stage: string;
  scheduled_start: string;
  teams: string;
  games: SeriesGame[];
}

export interface ProfileQc {
  clock_checks?: number;
  clock_mismatches?: number;
  paused_full_states_in_live_round?: number;
  tracked_events_buy_phase_dropped?: number;
  tracked_events_post_round_dropped?: number;
  rolled_back_games: { series_id: string; game_id: string }[];
  position_status_by_map: Record<string, Partial<Record<PositionStatus, number>>>;
  position_rule: string;
}

export interface ProfileResponse {
  query: ProfileQuery;
  team: ProfileTeam;
  mode: ProfileMode;
  sample: Sample;
  economy: Economy;
  time_windows: Record<TimeWindow, TimeWindowStats>;
  aggression: Aggression;
  maps: Record<string, MapProfile>;
  map_bounds: MapBounds | null;
  insights: Insight[];
  series: SeriesRow[];
  qc: ProfileQc;
}

/** FastAPI HTTPException body */
export interface ApiErrorBody {
  detail: string | { msg: string; loc: (string | number)[] }[];
}
