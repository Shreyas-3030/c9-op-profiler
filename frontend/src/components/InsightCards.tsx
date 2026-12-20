import { useEffect, useRef, useState } from "react";
import type { Confidence, Insight, ProfileMode } from "../types/api";
import { ConfidenceMark, Section } from "./ui";

/** Only flag an item when its own evidence is thinner than the sample confidence shown in the header. */
const RANK: Record<Confidence, number> = { low: 0, medium: 1, high: 2 };

/** Write text to the clipboard, falling back to execCommand outside secure contexts. */
async function writeClipboard(text: string): Promise<void> {
  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return;
    } catch {
      /* fall through to the legacy path */
    }
  }
  const ta = document.createElement("textarea");
  ta.value = text;
  ta.setAttribute("readonly", "");
  ta.style.position = "fixed";
  ta.style.opacity = "0";
  document.body.appendChild(ta);
  ta.select();
  const ok = document.execCommand("copy");
  document.body.removeChild(ta);
  if (!ok) throw new Error("copy failed");
}

/** Minimal text button: copies the Markdown brief and briefly confirms. */
function CopyBrief({ getText }: { getText: () => string }) {
  const [state, setState] = useState<"idle" | "copied" | "failed">("idle");
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const copy = async () => {
    let next: "copied" | "failed" = "copied";
    try {
      await writeClipboard(getText());
    } catch {
      next = "failed";
    }
    setState(next);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setState("idle"), 1600);
  };
  return (
    <button
      type="button"
      onClick={copy}
      title="Copy the team/map summary and every recommendation as Markdown"
      className={`inline-flex items-center gap-1.5 text-[11px] transition-colors ${
        state === "copied" ? "text-c9" : state === "failed" ? "text-threat" : "text-fg-3 hover:text-fg"
      }`}
    >
      <svg width="11" height="11" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1" aria-hidden>
        {state === "copied" ? (
          <path d="M2.5 6.5l2.25 2.25L9.5 3.5" strokeLinecap="round" strokeLinejoin="round" />
        ) : (
          <>
            <rect x="3.5" y="3.5" width="7" height="7" rx="1" />
            <path d="M8.5 3.5V2.5a1 1 0 0 0-1-1h-5a1 1 0 0 0-1 1v5a1 1 0 0 0 1 1h1" />
          </>
        )}
      </svg>
      <span aria-live="polite">{state === "copied" ? "Copied" : state === "failed" ? "Copy failed" : "Copy brief"}</span>
    </button>
  );
}

/** Editorial tactical brief: one accent rule per item, no nested boxes, no badge spam. */
export function TacticalBrief({
  insights,
  mode,
  confidence,
  opRounds,
  getBrief,
  className = "",
}: {
  insights: Insight[];
  mode: ProfileMode;
  confidence: Confidence;
  opRounds: number;
  getBrief: () => string;
  className?: string;
}) {
  const self = mode === "self_scout";
  const bar = self ? "bg-warn" : "bg-threat";
  return (
    <Section
      title={self ? "Self-scout · Predictability" : "Anti-strat playbook"}
      right={
        <>
          <ConfidenceMark level={confidence} n={opRounds} />
          <span className="h-3 w-px bg-line" aria-hidden />
          <CopyBrief getText={getBrief} />
        </>
      }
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
                <span className="num text-[10px] text-fg-3">{String(i + 1).padStart(2, "0")}</span>
                <h3 className="min-w-0 flex-1 truncate text-[13px] font-semibold text-fg" title={ins.title}>
                  {ins.title}
                </h3>
                {RANK[ins.confidence] < RANK[confidence] && (
                  <span className="shrink-0 text-[10px] text-fg-3">{ins.confidence === "low" ? "low sample" : "medium sample"}</span>
                )}
              </div>
              <p className="mt-0.5 line-clamp-2 text-[12px] leading-[1.45] text-fg-3">{ins.finding}</p>
              <p className="mt-1 text-[12px] leading-[1.45] text-fg-2">
                <span className={`font-semibold ${self ? "text-warn" : "text-threat"}`}>{self ? "Adjustment:" : "Counter:"}</span> {ins.recommendation}
              </p>
            </li>
          ))}
        </ol>
      )}
    </Section>
  );
}
