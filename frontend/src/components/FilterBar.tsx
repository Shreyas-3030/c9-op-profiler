import type { ReactNode } from "react";
import { DEFAULT_FILTERS, type Dashboard, type FilterState } from "../hooks/useDashboard";
import { API_BASE_URL } from "../lib/api";
import { CLOUD9_GC_ID, CLOUD9_IDS, CLOUD9_VCT_ID, title } from "../lib/format";
import type { SideFilter, TimeWindowFilter, WeaponFilter } from "../types/api";
import { TeamCombobox } from "./TeamCombobox";

const SIDES: { v: SideFilter; label: string }[] = [
  { v: "all", label: "All" },
  { v: "defense", label: "Def" },
  { v: "attack", label: "Atk" },
];
const WEAPONS: { v: WeaponFilter; label: string }[] = [
  { v: "both", label: "Both" },
  { v: "operator", label: "Op" },
  { v: "odin", label: "Odin" },
];
const WINDOWS: { v: TimeWindowFilter; label: string }[] = [
  { v: "all", label: "All" },
  { v: "0-20s", label: "0–20s" },
  { v: "20-40s", label: "20–40s" },
  { v: "40s+", label: "40s+" },
];
const MAX_SERIES = [3, 5, 10, 15, 20, 30, 45, 60];

function Seg<T extends string>({
  options,
  value,
  onChange,
  label,
  mono = false,
}: {
  options: { v: T; label: string }[];
  value: T;
  onChange: (v: T) => void;
  label: string;
  mono?: boolean;
}) {
  return (
    <div className="inline-flex items-center gap-1.5">
      <span className="label text-[11px]">{label}</span>
      <div role="group" aria-label={label} className={`seg ${mono ? "num text-[11px]" : ""}`}>
        {options.map((o) => (
          <button key={o.v} type="button" aria-pressed={value === o.v} onClick={() => onChange(o.v)}>
            {o.label}
          </button>
        ))}
      </div>
    </div>
  );
}

function Select({ label, value, onChange, children, mono = false, width }: {
  label: string;
  value: string | number;
  onChange: (v: string) => void;
  children: ReactNode;
  mono?: boolean;
  width?: string;
}) {
  return (
    <label className="tool" style={{ width }}>
      <span className="k">{label}</span>
      <select className={`min-w-0 flex-1 ${mono ? "num" : ""}`} value={value} onChange={(e) => onChange(e.target.value)}>
        {children}
      </select>
    </label>
  );
}

function StatusDot({ d }: { d: Dashboard }) {
  const h = d.health;
  const ok = h?.status === "ok";
  const color = !h ? "bg-warn" : ok ? "bg-emerald-400" : "bg-threat";
  const text = !h ? `Connecting to ${API_BASE_URL}` : ok ? "API online" : "Data missing";
  return (
    <div
      className="flex items-center gap-2 text-[11px] text-fg-3"
      title={h ? `parser v${h.parser_version} · ${h.cached_series} series cached locally` : undefined}
    >
      <span className={`h-1.5 w-1.5 rounded-full ${color}`} aria-hidden />
      <span>{text}</span>
      {h?.valid_series !== undefined && (
        <span className="num hidden text-fg-4 xl:inline">
          {h.valid_series} series · {h.cached_series} cached
        </span>
      )}
    </div>
  );
}

export function TopBar({ d }: { d: Dashboard }) {
  const { filters: f, update, selectTeam, options, teams, quickSelect } = d;
  const isC9 = CLOUD9_IDS.has(f.teamId);
  // Reset keeps the team, and the manual self-scout toggle has no effect on Cloud9 teams.
  const dirty = (Object.keys(DEFAULT_FILTERS) as (keyof FilterState)[]).some(
    (k) => k !== "teamId" && !(k === "selfScoutManual" && isC9) && f[k] !== DEFAULT_FILTERS[k],
  );
  const presets = [
    { id: CLOUD9_VCT_ID, label: "Cloud9 VCT" },
    { id: CLOUD9_GC_ID, label: "Cloud9 GC" },
  ];
  const set =
    <K extends keyof FilterState>(k: K) =>
    (v: FilterState[K]) =>
      update(k, v);

  return (
    <header className="sticky top-0 z-30 border-b border-line bg-canvas/95 backdrop-blur-sm">
      {/* Row 1: identity, subject, mode, status */}
      <div className="flex h-11 items-center gap-3 px-4 lg:px-5">
        <div className="flex shrink-0 items-center gap-2 pr-2">
          <svg viewBox="0 0 20 20" className="h-4 w-4" aria-hidden>
            <circle cx="10" cy="10" r="7" fill="none" stroke="#00AEEF" strokeWidth="1.5" />
            <path d="M10 1v5M10 14v5M1 10h5M14 10h5" stroke="#00AEEF" strokeWidth="1.5" />
          </svg>
          <span className="font-display text-[15px] font-bold tracking-[0.06em] text-fg">
            C9 <span className="text-fg-4">//</span> OP PROFILER
          </span>
        </div>

        <div className="h-5 w-px bg-line" aria-hidden />

        <div className="flex items-center gap-1">
          {presets.map((p) => {
            const on = f.teamId === p.id;
            const n = quickSelect.find((q) => q.team_id === p.id)?.valid_series;
            return (
              <button
                key={p.id}
                type="button"
                aria-pressed={on}
                onClick={() => selectTeam(p.id)}
                className={`inline-flex h-7 items-center gap-1.5 rounded-[4px] border px-2.5 text-[12px] font-medium transition-colors ${
                  on ? "border-c9/50 bg-c9/10 text-c9" : "border-line text-fg-2 hover:border-line-strong hover:bg-raised hover:text-fg"
                }`}
              >
                {p.label}
                {n !== undefined && <span className={`num text-[10px] ${on ? "text-c9/70" : "text-fg-4"}`}>{n}</span>}
              </button>
            );
          })}
        </div>

        <TeamCombobox teams={teams} value={f.teamId} onChange={selectTeam} />

        <button
          type="button"
          role="switch"
          aria-checked={d.selfScout}
          disabled={isC9}
          onClick={() => update("selfScoutManual", !f.selfScoutManual)}
          title={
            isC9
              ? "Cloud9 rosters are always self-scouted. Pick an opponent for anti-strat mode."
              : "Toggle between opponent anti-strat and self-scout framing"
          }
          className="inline-flex h-7 items-center gap-2 rounded-[4px] border border-line px-2.5 text-[12px] font-medium text-fg-2 transition-colors enabled:hover:border-line-strong enabled:hover:bg-raised disabled:cursor-default"
        >
          <span className={`h-1.5 w-1.5 rounded-full ${d.selfScout ? "bg-warn" : "bg-threat"}`} aria-hidden />
          <span className="label text-[11px] text-fg-3">Mode</span>
          <span className={d.selfScout ? "text-warn" : "text-fg"}>{d.selfScout ? "Self-scout" : "Opponent"}</span>
          {isC9 && <span className="text-[10px] text-fg-4">auto</span>}
        </button>

        <div className="ml-auto">
          <StatusDot d={d} />
        </div>
      </div>

      {/* Row 2: one filter row */}
      <div className="flex min-h-11 flex-wrap items-center gap-x-2 gap-y-1.5 border-t border-line px-4 py-1.5 lg:px-5">
        <Select label="Map" value={f.mapName} onChange={set("mapName")} width="132px">
          <option value="">All maps</option>
          {options?.maps.map((m) => (
            <option key={m} value={m}>
              {title(m)}
            </option>
          ))}
        </Select>
        <Select label="Player" value={f.playerId} onChange={set("playerId")} width="160px">
          <option value="">All</option>
          {options?.players.map((p) => (
            <option key={p.player_id} value={p.player_id}>
              {p.name} ({p.games})
            </option>
          ))}
        </Select>
        <Select label="Agent" value={f.agent} onChange={set("agent")} width="132px">
          <option value="">All</option>
          {options?.agents.map((a) => (
            <option key={a.agent_id} value={a.agent_id}>
              {title(a.name)}
            </option>
          ))}
        </Select>
        <Seg label="Side" options={SIDES} value={f.side} onChange={set("side")} />
        <Seg label="Weapon" options={WEAPONS} value={f.weapon} onChange={set("weapon")} />
        <Select label="Patch" value={f.patch} onChange={set("patch")} mono width="112px">
          <option value="">All</option>
          {options?.patches.map((p) => (
            <option key={p} value={p}>
              {p}
            </option>
          ))}
        </Select>
        <Seg label="Window" options={WINDOWS} value={f.timeWindow} onChange={set("timeWindow")} mono />
        <Select label="Max series" value={f.maxSeries} onChange={(v) => update("maxSeries", Number(v))} mono width="118px">
          {MAX_SERIES.map((n) => (
            <option key={n} value={n}>
              {n}
            </option>
          ))}
        </Select>
        <button
          type="button"
          onClick={d.reset}
          title={dirty ? "Restore default filters (keeps the selected team)" : "Filters are at their defaults"}
          className={`btn-ghost ${dirty ? "border-c9/50 text-c9 hover:border-c9/80 hover:text-c9" : ""}`}
        >
          Reset
        </button>
      </div>

      {/* loading hairline */}
      <div className="absolute inset-x-0 bottom-[-1px] h-px overflow-hidden" aria-hidden>
        {d.loading && <div className="indeterminate h-full w-1/4 bg-c9" />}
      </div>
    </header>
  );
}
