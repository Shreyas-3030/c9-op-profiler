import { WINDOWS } from "../lib/format";
import type { TimeWindow, TimeWindowFilter, TimeWindowStats } from "../types/api";
import { Bar, Panel } from "./ui";

const BLURB: Record<TimeWindow, string> = {
  "0-20s": "Opening picks",
  "20-40s": "Map control",
  "40s+": "Rotations, retakes, post-plant",
};

export function TimeWindowPanel({
  windows,
  active,
  onSelect,
}: {
  windows: Record<TimeWindow, TimeWindowStats>;
  active: TimeWindowFilter;
  onSelect: (w: TimeWindowFilter) => void;
}) {
  const total = windows["0-20s"].engagement_share.d;
  const dom = total ? WINDOWS.reduce((a, b) => (windows[b].engagement_share.n > windows[a].engagement_share.n ? b : a)) : null;

  return (
    <Panel
      title="Time-window breakdown"
      subtitle={<>Operator/Odin kills + damage events by round clock · {total} total. Click a window to filter the map.</>}
      right={
        active !== "all" && (
          <button type="button" onClick={() => onSelect("all")} className="text-[11px] text-c9 hover:underline">
            Clear
          </button>
        )
      }
    >
      <div className="flex flex-col gap-2">
        {WINDOWS.map((w) => {
          const s = windows[w];
          const on = active === w;
          const isDom = dom === w;
          return (
            <button
              key={w}
              type="button"
              aria-pressed={on}
              onClick={() => onSelect(on ? "all" : w)}
              className={`group rounded-lg border px-3 py-2.5 text-left transition ${
                on
                  ? "border-c9/70 bg-c9/10 shadow-[0_0_20px_-8px_var(--color-c9)]"
                  : "border-white/[0.06] bg-white/[0.02] hover:border-white/15 hover:bg-white/[0.04]"
              }`}
            >
              <div className="flex items-baseline justify-between gap-2">
                <div className="flex items-baseline gap-2">
                  <span className={`num text-sm font-semibold ${on ? "text-c9" : "text-slate-100"}`}>{w}</span>
                  <span className="text-[11px] text-slate-500">{BLURB[w]}</span>
                  {isDom && (
                    <span className="rounded bg-threat/15 px-1 text-[9px] font-bold tracking-wider text-threat-soft uppercase">
                      peak
                    </span>
                  )}
                </div>
                <span className="num text-sm text-slate-200">
                  {s.engagement_share.pct.toFixed(1)}%
                  <span className="ml-1.5 text-[11px] text-slate-500">({s.engagement_share.n})</span>
                </span>
              </div>
              <div className="mt-2">
                <Bar pct={s.engagement_share.pct} color={isDom ? "var(--color-threat)" : "var(--color-c9)"} />
              </div>
              <div className="num mt-1.5 flex flex-wrap gap-x-3 text-[11px] text-slate-500">
                <span>
                  <span className="text-slate-300">{s.op_kills}</span> kills
                </span>
                <span>
                  <span className="text-slate-300">{s.op_damage_events}</span> dmg
                </span>
                <span>
                  <span className="text-slate-300">{s.holder_deaths}</span> holder deaths
                </span>
                <span title={s.rounds_with_engagement.text}>
                  engaged in <span className="text-slate-300">{s.rounds_with_engagement.pct}%</span> of Op rounds
                </span>
              </div>
            </button>
          );
        })}
      </div>
    </Panel>
  );
}
