import type { ReactNode } from "react";
import { title, topEntry } from "../lib/format";
import type { ProfileResponse } from "../types/api";
import { ConfidenceBadge } from "./ui";

function Kpi({
  label,
  value,
  sub,
  accent = "c9",
  children,
}: {
  label: string;
  value: ReactNode;
  sub?: ReactNode;
  accent?: "c9" | "threat" | "warn" | "neutral";
  children?: ReactNode;
}) {
  const bar = { c9: "bg-c9", threat: "bg-threat", warn: "bg-warn", neutral: "bg-slate-500" }[accent];
  return (
    <div className="panel relative overflow-hidden px-4 py-3">
      <span className={`absolute inset-y-0 left-0 w-[3px] ${bar}`} aria-hidden />
      <div className="panel-title text-[10px]">{label}</div>
      <div className="mt-1.5 text-2xl leading-none font-semibold text-slate-50">{value}</div>
      {sub && <div className="mt-1.5 text-xs text-slate-400">{sub}</div>}
      {children}
    </div>
  );
}

export function KpiStrip({ p }: { p: ProfileResponse }) {
  const s = p.sample;
  const top = p.economy.carriers_by_player[0];
  const topAgent = top ? topEntry(top.agents)?.[0] : null;
  const ag = p.aggression.aggressive;
  const pa = p.aggression.passive;
  const classified = ag.d;

  return (
    <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5">
      <Kpi
        label="Operator / Odin presence"
        value={<span className="num">{s.op_round_rate.pct.toFixed(1)}%</span>}
        sub={
          <span className="num">
            {s.op_rounds} / {s.total_rounds} rounds
          </span>
        }
      >
        <div className="mt-2 text-[11px] text-slate-500">
          Used (kill/damage) in <span className="num text-slate-300">{s.usage_rounds.pct}%</span>
          {s.pickup_only_rounds > 0 && (
            <>
              {" "}· <span className="num text-slate-300">{s.pickup_only_rounds}</span> mid-round pickups
            </>
          )}
        </div>
      </Kpi>

      <Kpi
        label="Defense vs Attack"
        value={
          <span className="num flex items-baseline gap-2 text-xl">
            <span className="text-c9">{s.defense_op_rate.pct.toFixed(0)}%</span>
            <span className="text-sm text-slate-600">/</span>
            <span className="text-threat">{s.attack_op_rate.pct.toFixed(0)}%</span>
          </span>
        }
      >
        <div className="mt-2 flex gap-[2px] overflow-hidden rounded-full" aria-hidden>
          <div className="h-1.5 rounded-l bg-c9" style={{ flex: Math.max(s.defense_op_rounds, 0.001) }} />
          <div className="h-1.5 rounded-r bg-threat" style={{ flex: Math.max(s.attack_op_rounds, 0.001) }} />
        </div>
        <div className="num mt-1.5 flex justify-between text-[11px] text-slate-500">
          <span>DEF {s.defense_op_rate.n}/{s.defense_op_rate.d}</span>
          <span>ATK {s.attack_op_rate.n}/{s.attack_op_rate.d}</span>
        </div>
      </Kpi>

      <Kpi
        label="Top carrier"
        accent="threat"
        value={top ? <span className="truncate">{top.name}</span> : <span className="text-slate-600">—</span>}
        sub={
          top ? (
            <span>
              <span className="num text-slate-200">{top.share.pct}%</span> of loadouts ({top.share.n}/{top.share.d})
              {topAgent && <> · {title(topAgent)}</>}
            </span>
          ) : (
            "No carrier in sample"
          )
        }
      >
        {top && (
          <div className="num mt-2 text-[11px] text-slate-500">
            {top.op_kills} Op kills · {top.holder_deaths} deaths holding
          </div>
        )}
      </Kpi>

      <Kpi
        label="Defense posture"
        accent={ag.pct >= 50 ? "threat" : "c9"}
        value={
          classified ? (
            <span className="num flex items-baseline gap-1.5 text-xl">
              <span className="text-threat">{ag.n}</span>
              <span className="text-sm text-slate-600">:</span>
              <span className="text-c9">{pa.n}</span>
            </span>
          ) : (
            <span className="text-slate-600">—</span>
          )
        }
        sub={
          classified ? (
            <span>
              <span className="text-threat-soft">Aggressive {ag.pct}%</span> ·{" "}
              <span className="text-c9-soft">Passive {pa.pct}%</span>
            </span>
          ) : (
            "No classified defense setups"
          )
        }
      >
        {p.aggression.unclassified > 0 && (
          <div className="num mt-2 text-[11px] text-slate-500">{p.aggression.unclassified} unclassified</div>
        )}
      </Kpi>

      <Kpi
        label="Sample size"
        accent="neutral"
        value={
          <span className="num flex items-baseline gap-3 text-xl">
            <span>
              {s.total_series}
              <span className="ml-0.5 text-[10px] text-slate-500">SER</span>
            </span>
            <span>
              {s.total_games}
              <span className="ml-0.5 text-[10px] text-slate-500">GMS</span>
            </span>
            <span>
              {s.total_rounds}
              <span className="ml-0.5 text-[10px] text-slate-500">RDS</span>
            </span>
          </span>
        }
      >
        <div className="mt-2">
          <ConfidenceBadge level={s.confidence} n={s.op_rounds} />
        </div>
      </Kpi>
    </div>
  );
}
