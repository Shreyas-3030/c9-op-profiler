import type { ReactNode } from "react";
import { scopeLabel, title, topEntry } from "../lib/format";
import type { ProfileResponse } from "../types/api";
import { ConfidenceMark, Hint } from "./ui";

function Cell({
  label,
  hint,
  children,
  sub,
  className = "",
}: {
  label: string;
  hint?: string;
  children: ReactNode;
  sub?: ReactNode;
  className?: string;
}) {
  return (
    <div className={`hair-l flex min-w-0 flex-col justify-center gap-1 px-4 first:border-l-0 ${className}`}>
      <span className="label flex items-center gap-1 text-[11px]">
        {label}
        {hint && <Hint text={hint} label={label} />}
      </span>
      <div className="flex min-w-0 items-baseline gap-2 leading-none">{children}</div>
      {sub && <div className="truncate text-[11px] leading-none text-fg-2">{sub}</div>}
    </div>
  );
}

/** Two-part split bar. */
function Split({ a, b, ca, cb }: { a: number; b: number; ca: string; cb: string }) {
  const t = a + b;
  return (
    <div className="flex h-[3px] w-full gap-px" aria-hidden>
      <div style={{ flex: t ? a : 1, background: t ? ca : "var(--color-fg-4)" }} />
      <div style={{ flex: t ? b : 1, background: t ? cb : "var(--color-fg-4)" }} />
    </div>
  );
}

export function KpiStrip({ p }: { p: ProfileResponse }) {
  const s = p.sample;
  const top = p.economy.carriers_by_player[0];
  const topAgent = top ? topEntry(top.agents)?.[0] : null;
  const ag = p.aggression.aggressive;
  const pa = p.aggression.passive;
  const agPct = ag.d ? Math.round((100 * ag.n) / ag.d) : 0;
  const self = p.mode === "self_scout";
  const scope = scopeLabel(p.query);

  return (
    <div className="surface grid h-16 grid-cols-[minmax(200px,1.35fr)_repeat(5,minmax(0,1fr))] overflow-hidden">
      {/* Subject */}
      <div className="flex min-w-0 flex-col justify-center gap-1 px-4">
        <div className="flex min-w-0 items-center gap-2">
          <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${self ? "bg-warn" : "bg-threat"}`} aria-hidden />
          <span className="truncate font-display text-[19px] leading-none font-semibold tracking-[0.02em] text-fg">
            {p.team.name}
          </span>
        </div>
        <span className="truncate text-[11px] leading-none text-fg-3">
          <span className={self ? "text-warn/90" : "text-fg-2"}>{self ? "Self-scout" : "Opponent scout"}</span> · {scope}
        </span>
      </div>

      <Cell
        label="Op / Odin presence"
        hint="Rounds with an Op/Odin held after the buy; “used” = it dealt a kill or damage."
        sub={
          <>
            used in <span className="num text-fg">{s.usage_rounds.pct}%</span>
            {s.pickup_only_rounds > 0 && (
              <>
                {" "}· <span className="num text-fg">{s.pickup_only_rounds}</span> {s.pickup_only_rounds === 1 ? "pickup" : "pickups"}
              </>
            )}
          </>
        }
      >
        <span className="num text-[20px] font-medium text-fg">{s.op_round_rate.pct.toFixed(1)}%</span>
        <span className="num text-[11px] text-fg-2">
          {s.op_rounds}/{s.total_rounds}
        </span>
      </Cell>

      <Cell
        label="Op rate · def vs atk"
        hint="Share of defense rounds (cyan) vs. attack rounds (gray) with an Op/Odin."
        sub={<Split a={s.defense_op_rounds} b={s.attack_op_rounds} ca="var(--color-c9)" cb="var(--color-fg-3)" />}>
        <span className="num text-[15px] text-fg">
          <span className="text-c9">{s.defense_op_rate.pct.toFixed(0)}%</span>
          <span className="mx-1.5 text-fg-4">/</span>
          {s.attack_op_rate.pct.toFixed(0)}%
        </span>
      </Cell>

      <Cell
        label="Top carrier"
        sub={
          top ? (
            <>
              <span className="num text-fg">{top.share.pct.toFixed(0)}%</span> of loadouts{topAgent && <> · {title(topAgent)}</>}
            </>
          ) : (
            "No carrier in sample"
          )
        }
      >
        <span className="truncate text-[15px] font-semibold text-fg">{top ? top.name : "—"}</span>
        {top && <span className="num text-[11px] text-fg-2">{top.op_kills} Op K</span>}
      </Cell>

      <Cell
        label="Defense posture"
        hint="Aggressive = early forward peeks for first contact; Passive = anchoring a site angle."
        sub={ag.d ? <Split a={ag.n} b={pa.n} ca="var(--color-threat)" cb="var(--color-fg-3)" /> : "No classified setups"}
      >
        {ag.d ? (
          <span className="num text-[15px] text-fg">
            <span className={agPct >= 50 ? "text-threat" : ""}>Agg {agPct}%</span>
            <span className="mx-1.5 text-fg-4">/</span>
            Pass {100 - agPct}%
          </span>
        ) : (
          <span className="text-fg-3">—</span>
        )}
      </Cell>

      <Cell label="Sample" sub={<ConfidenceMark level={s.confidence} n={s.op_rounds} />}>
        <span className="num text-[15px] text-fg">
          {s.total_series}
          <span className="ml-0.5 text-[10px] text-fg-2">ser</span>
          <span className="mx-1.5 text-fg-4">·</span>
          {s.total_games}
          <span className="ml-0.5 text-[10px] text-fg-2">maps</span>
          <span className="mx-1.5 text-fg-4">·</span>
          {s.total_rounds}
          <span className="ml-0.5 text-[10px] text-fg-2">rds</span>
        </span>
      </Cell>
    </div>
  );
}
