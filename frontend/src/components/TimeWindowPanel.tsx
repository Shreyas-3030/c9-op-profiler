import { WINDOWS } from "../lib/format";
import type { TimeWindow, TimeWindowFilter, TimeWindowStats } from "../types/api";
import { Bar, Hint, Section } from "./ui";

const BLURB: Record<TimeWindow, string> = {
  "0-20s": "Opening",
  "20-40s": "Map control",
  "40s+": "Late / post-plant",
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
  const peak = total
    ? WINDOWS.reduce((a, b) => (windows[b].engagement_share.n > windows[a].engagement_share.n ? b : a))
    : null;

  return (
    <Section
      title={
        <span className="flex items-center gap-1">
          Round clock
          <Hint
            label="Round clock"
            text="Time after barriers drop: 0–20s opening picks, 20–40s map control, 40s+ late round / post-plant."
          />
        </span>
      }
      meta={<span className="num">{total} Op kills + dmg events</span>}
      right={
        active !== "all" ? (
          <button type="button" onClick={() => onSelect("all")} className="text-[11px] text-c9 hover:underline">
            Show all
          </button>
        ) : (
          <span className="text-[11px] text-fg-3">click to filter map</span>
        )
      }
    >
      <div className="grid grid-cols-3">
        {WINDOWS.map((w, i) => {
          const s = windows[w];
          const on = active === w;
          return (
            <button
              key={w}
              type="button"
              aria-pressed={on}
              onClick={() => onSelect(on ? "all" : w)}
              className={`relative flex flex-col gap-1.5 px-3.5 pt-2.5 pb-3 text-left transition-colors ${i > 0 ? "hair-l" : ""} ${
                on ? "bg-raised" : "hover:bg-raised/60"
              }`}
            >
              {on && <span className="absolute inset-x-0 top-0 h-[2px] bg-c9" aria-hidden />}
              <div className="flex items-baseline justify-between gap-1">
                <span className={`num text-[12px] font-medium ${on ? "text-c9" : "text-fg-2"}`}>{w.replace("-", "–")}</span>
                <span className="truncate text-[10px] text-fg-3">{peak === w ? "peak" : BLURB[w]}</span>
              </div>
              <span className="num text-[20px] leading-none font-medium text-fg">{s.engagement_share.pct.toFixed(0)}%</span>
              <Bar pct={s.engagement_share.pct} color={on || active === "all" ? "var(--color-c9)" : "var(--color-fg-3)"} height={3} />
              <span className="num text-[11px] text-fg-2">
                {s.op_kills}K · {s.op_damage_events} dmg
              </span>
            </button>
          );
        })}
      </div>
    </Section>
  );
}
