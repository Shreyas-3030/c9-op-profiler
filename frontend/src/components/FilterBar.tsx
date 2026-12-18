import type { ReactNode } from "react";
import type { Dashboard, FilterState } from "../hooks/useDashboard";
import { CLOUD9_GC_ID, CLOUD9_IDS, CLOUD9_VCT_ID, title } from "../lib/format";
import type { SideFilter, TimeWindowFilter, WeaponFilter } from "../types/api";
import { TeamCombobox } from "./TeamCombobox";

const SIDES: { v: SideFilter; label: string }[] = [
  { v: "all", label: "All" },
  { v: "defense", label: "Defense" },
  { v: "attack", label: "Attack" },
];
const WEAPONS: { v: WeaponFilter; label: string }[] = [
  { v: "both", label: "Both" },
  { v: "operator", label: "Operator" },
  { v: "odin", label: "Odin" },
];
const WINDOWS: { v: TimeWindowFilter; label: string }[] = [
  { v: "all", label: "All" },
  { v: "0-20s", label: "0-20s" },
  { v: "20-40s", label: "20-40s" },
  { v: "40s+", label: "40s+" },
];
const MAX_SERIES = [3, 5, 10, 15, 20, 30, 45, 60];

function Seg<T extends string>({
  options,
  value,
  onChange,
  label,
}: {
  options: { v: T; label: string }[];
  value: T;
  onChange: (v: T) => void;
  label: string;
}) {
  return (
    <div role="group" aria-label={label} className="seg">
      {options.map((o) => (
        <button key={o.v} type="button" aria-pressed={value === o.v} onClick={() => onChange(o.v)}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

function Field({ label, children, className = "" }: { label: string; children: ReactNode; className?: string }) {
  return (
    <label className={`block min-w-0 ${className}`}>
      <span className="field-label">{label}</span>
      {children}
    </label>
  );
}

export function FilterBar({ d }: { d: Dashboard }) {
  const { filters: f, update, selectTeam, options, teams, quickSelect } = d;
  const isC9 = CLOUD9_IDS.has(f.teamId);
  const qsName = (id: string) => quickSelect.find((q) => q.team_id === id);
  const presets = [
    { id: CLOUD9_VCT_ID, label: "Cloud9 (VCT)" },
    { id: CLOUD9_GC_ID, label: "Cloud9 GC" },
  ];
  const set =
    <K extends keyof FilterState>(k: K) =>
    (v: FilterState[K]) =>
      update(k, v);

  return (
    <div className="panel sticky top-0 z-20 rounded-t-none border-t-0 px-4 py-3 lg:px-5">
      <div className="flex flex-wrap items-end gap-x-4 gap-y-3">
        {/* Team presets */}
        <div>
          <span className="field-label">Quick select</span>
          <div className="flex gap-1.5">
            {presets.map((p) => {
              const on = f.teamId === p.id;
              const n = qsName(p.id)?.valid_series;
              return (
                <button
                  key={p.id}
                  type="button"
                  aria-pressed={on}
                  onClick={() => selectTeam(p.id)}
                  className={`h-9 rounded-md border px-3 text-xs font-semibold transition ${
                    on
                      ? "border-c9 bg-c9 text-ink-950 shadow-[0_0_18px_-4px_var(--color-c9)]"
                      : "border-c9/30 bg-c9/5 text-c9 hover:border-c9/60 hover:bg-c9/10"
                  }`}
                >
                  {p.label}
                  {n !== undefined && <span className={`num ml-1.5 text-[10px] ${on ? "text-ink-900/70" : "text-c9/60"}`}>{n}</span>}
                </button>
              );
            })}
          </div>
        </div>

        <Field label="Team" className="w-60">
          <TeamCombobox teams={teams} value={f.teamId} onChange={selectTeam} />
        </Field>

        {/* Self-scouting toggle */}
        <div>
          <span className="field-label">Mode</span>
          <button
            type="button"
            role="switch"
            aria-checked={d.selfScout}
            disabled={isC9}
            onClick={() => update("selfScoutManual", !f.selfScoutManual)}
            title={
              isC9
                ? "Cloud9 rosters are always self-scouted (backend rule). Pick an opponent to switch to Anti-Strat."
                : "Frame insights as predictability warnings for this team"
            }
            className={`flex h-9 items-center gap-2.5 rounded-md border px-3 text-xs font-semibold transition disabled:cursor-not-allowed ${
              d.selfScout
                ? "border-warn/60 bg-warn/10 text-warn shadow-[0_0_20px_-6px_var(--color-warn)]"
                : "border-threat/40 bg-threat/5 text-threat-soft hover:border-threat/70"
            }`}
          >
            <span
              className={`relative h-4 w-7 rounded-full transition ${d.selfScout ? "bg-warn/80" : "bg-white/15"}`}
              aria-hidden
            >
              <span
                className={`absolute top-0.5 h-3 w-3 rounded-full bg-ink-950 transition-all ${d.selfScout ? "left-3.5" : "left-0.5"}`}
              />
            </span>
            {d.selfScout ? "Self-Scouting Mode" : "Opponent Scouting"}
            {isC9 && <span className="text-[9px] font-bold tracking-wider opacity-70">AUTO</span>}
          </button>
        </div>

        <div className="ml-auto flex items-end gap-2">
          <Field label="Max series" className="w-24">
            <select className="control num" value={f.maxSeries} onChange={(e) => update("maxSeries", Number(e.target.value))}>
              {MAX_SERIES.map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </select>
          </Field>
          <button
            type="button"
            onClick={d.reset}
            className="h-9 rounded-md border border-white/10 px-3 text-xs text-slate-400 transition hover:border-white/25 hover:text-slate-200"
          >
            Reset
          </button>
        </div>
      </div>

      <div className="mt-3 flex flex-wrap items-end gap-x-4 gap-y-3 border-t border-white/[0.05] pt-3">
        <Field label="Map" className="w-36">
          <select className="control" value={f.mapName} onChange={(e) => update("mapName", e.target.value)}>
            <option value="">All maps</option>
            {options?.maps.map((m) => (
              <option key={m} value={m}>
                {title(m)}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Player" className="w-40">
          <select className="control" value={f.playerId} onChange={(e) => update("playerId", e.target.value)}>
            <option value="">All players</option>
            {options?.players.map((p) => (
              <option key={p.player_id} value={p.player_id}>
                {p.name} ({p.games})
              </option>
            ))}
          </select>
        </Field>
        <Field label="Agent" className="w-36">
          <select className="control" value={f.agent} onChange={(e) => update("agent", e.target.value)}>
            <option value="">All agents</option>
            {options?.agents.map((a) => (
              <option key={a.agent_id} value={a.agent_id}>
                {title(a.name)}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Patch" className="w-28">
          <select className="control num" value={f.patch} onChange={(e) => update("patch", e.target.value)}>
            <option value="">All</option>
            {options?.patches.map((p) => (
              <option key={p} value={p}>
                {p}
              </option>
            ))}
          </select>
        </Field>
        <div>
          <span className="field-label">Side</span>
          <Seg label="Side" options={SIDES} value={f.side} onChange={set("side")} />
        </div>
        <div>
          <span className="field-label">Weapon</span>
          <Seg label="Weapon" options={WEAPONS} value={f.weapon} onChange={set("weapon")} />
        </div>
        <div>
          <span className="field-label">Time window</span>
          <Seg label="Time window" options={WINDOWS} value={f.timeWindow} onChange={set("timeWindow")} />
        </div>
      </div>
    </div>
  );
}
