import type { ReactNode } from "react";
import type { Confidence } from "../types/api";

export function Panel({
  title,
  subtitle,
  right,
  children,
  className = "",
}: {
  title: string;
  subtitle?: ReactNode;
  right?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={`panel flex flex-col ${className}`}>
      <header className="flex items-start justify-between gap-3 border-b border-white/[0.06] px-4 py-3">
        <div className="min-w-0">
          <h2 className="panel-title flex items-center gap-2">
            <span className="h-3 w-[3px] rounded-full bg-c9" aria-hidden />
            {title}
          </h2>
          {subtitle && <p className="mt-1 text-xs text-slate-500">{subtitle}</p>}
        </div>
        {right && <div className="flex shrink-0 items-center gap-2">{right}</div>}
      </header>
      <div className="flex-1 p-4">{children}</div>
    </section>
  );
}

type Tone = "c9" | "threat" | "warn" | "neutral" | "ok";
const TONE: Record<Tone, string> = {
  c9: "border-c9/40 bg-c9/10 text-c9-soft",
  threat: "border-threat/40 bg-threat/10 text-threat-soft",
  warn: "border-warn/40 bg-warn/10 text-warn-soft",
  ok: "border-emerald-400/40 bg-emerald-400/10 text-emerald-300",
  neutral: "border-white/10 bg-white/[0.04] text-slate-300",
};

export function Badge({ tone = "neutral", children, title }: { tone?: Tone; children: ReactNode; title?: string }) {
  return (
    <span
      title={title}
      className={`inline-flex items-center gap-1 whitespace-nowrap rounded border px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider ${TONE[tone]}`}
    >
      {children}
    </span>
  );
}

const CONF_TONE: Record<Confidence, Tone> = { high: "ok", medium: "c9", low: "warn" };
const CONF_ICON: Record<Confidence, string> = { high: "●●●", medium: "●●○", low: "●○○" };

export function ConfidenceBadge({ level, n }: { level: Confidence; n?: number }) {
  return (
    <Badge tone={CONF_TONE[level]} title={n !== undefined ? `Based on ${n} observations` : undefined}>
      <span className="tracking-[-0.1em]" aria-hidden>
        {CONF_ICON[level]}
      </span>
      {level} confidence
    </Badge>
  );
}

export function Spinner({ className = "h-4 w-4" }: { className?: string }) {
  return (
    <svg className={`animate-spin text-c9 ${className}`} viewBox="0 0 24 24" fill="none" aria-hidden>
      <circle cx="12" cy="12" r="10" stroke="currentColor" strokeOpacity="0.2" strokeWidth="3" />
      <path d="M22 12a10 10 0 0 0-10-10" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
    </svg>
  );
}

export function EmptyState({
  icon = "⌖",
  title,
  children,
}: {
  icon?: string;
  title: string;
  children?: ReactNode;
}) {
  return (
    <div className="flex flex-col items-center justify-center gap-2 px-6 py-10 text-center">
      <div className="grid h-10 w-10 place-items-center rounded-full border border-white/10 bg-white/[0.03] text-lg text-slate-500">
        {icon}
      </div>
      <p className="text-sm font-medium text-slate-300">{title}</p>
      {children && <div className="max-w-md text-xs leading-relaxed text-slate-500">{children}</div>}
    </div>
  );
}

/** Horizontal proportion bar, 4px rounded data end anchored left. */
export function Bar({ pct, color, height = 6 }: { pct: number; color: string; height?: number }) {
  const w = Math.max(0, Math.min(100, pct));
  return (
    <div className="w-full overflow-hidden rounded-full bg-white/[0.05]" style={{ height }}>
      <div
        className="h-full rounded-r transition-[width] duration-500"
        style={{ width: `${w}%`, background: color, minWidth: w > 0 ? 2 : 0 }}
      />
    </div>
  );
}
