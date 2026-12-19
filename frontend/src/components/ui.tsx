import type { ReactNode } from "react";
import type { Confidence } from "../types/api";

/** Flat panel: one hairline border, a quiet uppercase header, no shadows, no nested boxes. */
export function Section({
  title,
  meta,
  right,
  children,
  className = "",
  bodyClassName = "",
}: {
  title: ReactNode;
  meta?: ReactNode;
  right?: ReactNode;
  children: ReactNode;
  className?: string;
  bodyClassName?: string;
}) {
  return (
    <section className={`surface flex min-w-0 flex-col ${className}`}>
      <header className="hair-b flex h-9 shrink-0 items-center justify-between gap-3 px-3.5">
        <div className="flex min-w-0 items-baseline gap-2.5">
          <h2 className="label shrink-0 text-fg-2">{title}</h2>
          {meta && <span className="truncate text-[11px] text-fg-3">{meta}</span>}
        </div>
        {right && <div className="flex shrink-0 items-center gap-2">{right}</div>}
      </header>
      <div className={`min-h-0 flex-1 ${bodyClassName}`}>{children}</div>
    </section>
  );
}

/** Slim proportion bar. */
export function Bar({ pct, color = "var(--color-c9)", height = 4 }: { pct: number; color?: string; height?: number }) {
  const w = Math.max(0, Math.min(100, pct));
  return (
    <div className="w-full bg-white/[0.06]" style={{ height }}>
      <div className="h-full transition-[width] duration-300" style={{ width: `${w}%`, background: color, minWidth: w > 0 ? 2 : 0 }} />
    </div>
  );
}

const CONF_TEXT: Record<Confidence, string> = { high: "High confidence", medium: "Medium confidence", low: "Low sample" };
const CONF_DOTS: Record<Confidence, number> = { high: 3, medium: 2, low: 1 };

/** Quiet inline sample-confidence marker: three ticks + text, no pill. */
export function ConfidenceMark({ level, n }: { level: Confidence; n?: number }) {
  return (
    <span className="inline-flex items-center gap-1.5 text-[11px] text-fg-3" title={n !== undefined ? `${n} Operator/Odin rounds` : undefined}>
      <span className="inline-flex gap-[2px]" aria-hidden>
        {[0, 1, 2].map((i) => (
          <span key={i} className={`h-2 w-[3px] ${i < CONF_DOTS[level] ? "bg-fg-2" : "bg-fg-4"}`} />
        ))}
      </span>
      {CONF_TEXT[level]}
    </span>
  );
}

export function Spinner({ className = "h-3.5 w-3.5" }: { className?: string }) {
  return (
    <svg className={`animate-spin text-c9 ${className}`} viewBox="0 0 24 24" fill="none" aria-hidden>
      <circle cx="12" cy="12" r="10" stroke="currentColor" strokeOpacity="0.2" strokeWidth="3" />
      <path d="M22 12a10 10 0 0 0-10-10" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
    </svg>
  );
}

export function EmptyState({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="flex flex-col items-start gap-1.5 px-4 py-8">
      <p className="text-[13px] font-medium text-fg-2">{title}</p>
      {children && <div className="max-w-md text-[12px] leading-relaxed text-fg-3">{children}</div>}
    </div>
  );
}
