import type { Confidence, Insight, ProfileMode } from "../types/api";
import { ConfidenceMark, Section } from "./ui";

/** Only flag an item when its own evidence is thinner than the sample confidence shown in the header. */
const RANK: Record<Confidence, number> = { low: 0, medium: 1, high: 2 };

/** Editorial tactical brief: one accent rule per item, no nested boxes, no badge spam. */
export function TacticalBrief({
  insights,
  mode,
  confidence,
  opRounds,
  className = "",
}: {
  insights: Insight[];
  mode: ProfileMode;
  confidence: Confidence;
  opRounds: number;
  className?: string;
}) {
  const self = mode === "self_scout";
  const bar = self ? "bg-warn" : "bg-threat";
  return (
    <Section
      title={self ? "Self-scout · Predictability" : "Anti-strat playbook"}
      right={<ConfidenceMark level={confidence} n={opRounds} />}
      className={className}
      bodyClassName="overflow-y-auto"
    >
      {insights.length === 0 ? (
        <p className="px-3.5 py-3 text-[12px] text-fg-3">No rule fired for this filter. Add series or widen side/weapon.</p>
      ) : (
        <ol>
          {insights.map((ins, i) => (
            <li key={ins.id} className="relative border-t border-line py-2.5 pr-3.5 pl-[22px] first:border-t-0">
              <span className={`absolute top-3 bottom-3 left-3 w-[2px] ${bar}`} aria-hidden />
              <div className="flex items-baseline gap-2">
                <span className="num text-[10px] text-fg-4">{String(i + 1).padStart(2, "0")}</span>
                <h3 className="min-w-0 flex-1 truncate text-[13px] font-semibold text-fg" title={ins.title}>
                  {ins.title}
                </h3>
                {RANK[ins.confidence] < RANK[confidence] && (
                  <span className="shrink-0 text-[10px] text-fg-4">{ins.confidence === "low" ? "low sample" : "medium sample"}</span>
                )}
              </div>
              <p className="mt-0.5 line-clamp-2 text-[12px] leading-[1.45] text-fg-3">{ins.finding}</p>
              <p className="mt-1 text-[12px] leading-[1.45] text-fg-2">
                <span className="font-semibold text-fg">{self ? "Adjustment:" : "Counter:"}</span> {ins.recommendation}
              </p>
            </li>
          ))}
        </ol>
      )}
    </Section>
  );
}
