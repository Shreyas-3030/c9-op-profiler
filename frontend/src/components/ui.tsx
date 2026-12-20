import { useEffect, useRef, useState, type ReactNode } from "react";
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

/**
 * Quiet (?) info mark with a one-line plain-English tooltip. The tooltip is
 * position: fixed so it is never clipped by panel overflow, and is clamped to
 * the viewport. Flat panel styling: hairline border, no shadow.
 */
export function Hint({ text, label = "More info" }: { text: string; label?: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  const [pos, setPos] = useState<{ x: number; y: number } | null>(null);

  const show = () => {
    const r = ref.current?.getBoundingClientRect();
    if (!r) return;
    const half = 260; // ~half the widest one-line tooltip + margin
    setPos({ x: Math.min(window.innerWidth - half, Math.max(half, r.left + r.width / 2)), y: r.bottom + 6 });
  };
  const hide = () => setPos(null);

  useEffect(() => {
    if (!pos) return;
    window.addEventListener("scroll", hide, true);
    window.addEventListener("resize", hide);
    return () => {
      window.removeEventListener("scroll", hide, true);
      window.removeEventListener("resize", hide);
    };
  }, [pos]);

  return (
    <span
      ref={ref}
      tabIndex={0}
      role="note"
      aria-label={`${label}: ${text}`}
      onMouseEnter={show}
      onMouseLeave={hide}
      onFocus={show}
      onBlur={hide}
      className="group inline-flex shrink-0 cursor-help items-center text-fg-3 outline-none"
    >
      <svg
        width="11"
        height="11"
        viewBox="0 0 12 12"
        className="opacity-60 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100 group-focus-visible:text-c9"
        aria-hidden
      >
        <circle cx="6" cy="6" r="5.25" fill="none" stroke="currentColor" strokeWidth="1" />
        <path
          d="M4.6 4.7a1.45 1.45 0 0 1 2.8.45c0 .95-1.4 1.15-1.4 2.05"
          fill="none"
          stroke="currentColor"
          strokeWidth="1"
          strokeLinecap="round"
        />
        <circle cx="6" cy="9" r="0.6" fill="currentColor" />
      </svg>
      {pos && (
        <span
          role="tooltip"
          className="pointer-events-none fixed z-50 w-max -translate-x-1/2 whitespace-nowrap rounded-[4px] border border-line-strong bg-panel px-2.5 py-1 font-sans text-[11px] leading-[1.45] font-normal tracking-normal text-fg-2 normal-case"
          style={{ left: pos.x, top: pos.y }}
        >
          {text}
        </span>
      )}
    </span>
  );
}
