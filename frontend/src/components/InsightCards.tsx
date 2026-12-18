import type { Insight, ProfileMode } from "../types/api";
import { ConfidenceBadge, EmptyState, Panel } from "./ui";

export function InsightCards({ insights, mode, team }: { insights: Insight[]; mode: ProfileMode; team: string }) {
  const self = mode === "self_scout";
  const accent = self ? "warn" : "threat";

  return (
    <Panel
      title={self ? "Self-Scout Predictability Warnings" : "Cloud9 Anti-Strat Playbook"}
      subtitle={
        self
          ? `Patterns opponents can read from ${team}'s Operator play. Deterministic rules; every number links to evidence.`
          : `Counter-plans against ${team}'s Operator play. Deterministic rules; every number links to evidence.`
      }
      right={
        <span
          className={`rounded border px-2 py-0.5 text-[10px] font-bold tracking-[0.2em] uppercase ${
            self ? "border-warn/50 text-warn" : "border-threat/50 text-threat"
          }`}
        >
          {self ? "Self-scout" : "Opponent"}
        </span>
      }
    >
      {insights.length === 0 ? (
        <EmptyState title="No rule fired for this filter">
          The sample doesn't meet any insight threshold yet. Add more series or widen side/weapon filters.
        </EmptyState>
      ) : (
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
          {insights.map((ins, i) => (
            <article
              key={ins.id}
              className={`group relative overflow-hidden rounded-lg border bg-ink-850 p-4 transition hover:-translate-y-0.5 ${
                accent === "warn"
                  ? "border-warn/25 hover:border-warn/50 hover:shadow-[0_10px_30px_-15px_var(--color-warn)]"
                  : "border-threat/25 hover:border-threat/50 hover:shadow-[0_10px_30px_-15px_var(--color-threat)]"
              }`}
            >
              <span
                className={`absolute inset-x-0 top-0 h-[2px] ${accent === "warn" ? "bg-warn" : "bg-threat"}`}
                aria-hidden
              />
              <header className="flex flex-wrap items-start justify-between gap-2">
                <div className="flex items-start gap-2.5">
                  <span
                    className={`num mt-0.5 grid h-6 w-6 shrink-0 place-items-center rounded text-[11px] font-bold ${
                      accent === "warn" ? "bg-warn/15 text-warn" : "bg-threat/15 text-threat"
                    }`}
                  >
                    {String(i + 1).padStart(2, "0")}
                  </span>
                  <div>
                    <div
                      className={`text-[9px] font-bold tracking-[0.2em] uppercase ${
                        accent === "warn" ? "text-warn/80" : "text-threat/80"
                      }`}
                    >
                      {self ? "⚠ " : "◆ "}
                      {ins.type}
                    </div>
                    <h3 className="text-sm leading-snug font-semibold text-slate-50">{ins.title}</h3>
                  </div>
                </div>
                <ConfidenceBadge level={ins.confidence} />
              </header>

              <p className="mt-3 text-xs leading-relaxed text-slate-400">{ins.finding}</p>

              <div
                className={`mt-3 rounded-md border-l-2 px-3 py-2 text-[13px] leading-relaxed font-medium ${
                  accent === "warn"
                    ? "border-warn bg-warn/[0.06] text-warn-soft"
                    : "border-threat bg-threat/[0.06] text-slate-100"
                }`}
              >
                <span className="mr-1 text-[10px] font-bold tracking-wider text-slate-500 uppercase">
                  {self ? "Fix" : "Counter"}
                </span>
                {ins.recommendation}
              </div>

              {ins.evidence.length > 0 && (
                <footer className="mt-3 flex flex-wrap gap-1.5">
                  {ins.evidence.map((ev, k) => (
                    <span
                      key={k}
                      className="num rounded border border-white/[0.08] bg-white/[0.03] px-1.5 py-0.5 text-[10px] text-slate-400"
                      title={`${ev.n} of ${ev.d}`}
                    >
                      <span className="text-slate-200">{ev.pct}%</span> · {ev.text}
                    </span>
                  ))}
                </footer>
              )}
            </article>
          ))}
        </div>
      )}
    </Panel>
  );
}
