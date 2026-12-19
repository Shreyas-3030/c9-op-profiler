import { useMemo, useState } from "react";
import { ACQUISITION_COLOR, ACQUISITION_LABEL, ACQUISITION_ORDER, SIDE_LABEL, title, topEntry } from "../lib/format";
import type { Economy, Frac, PossessionTimelineRow } from "../types/api";
import { Bar, EmptyState, Section } from "./ui";

/** Categorical player palette (validated on dark surfaces), assigned by carrier rank; 6th+ fold into Other. */
const PLAYER_COLORS = ["#0098D4", "#D98A0B", "#9B72E8", "#22B35E", "#D9579A"];
const OTHER_COLOR = "#4B5262";

function usePlayerColors(e: Economy) {
  return useMemo(() => {
    const map = new Map<string, string>();
    e.carriers_by_player.forEach((c, i) => map.set(c.player_id, PLAYER_COLORS[i] ?? OTHER_COLOR));
    return map;
  }, [e.carriers_by_player]);
}

export function LowerDeck({ e }: { e: Economy }) {
  const playerColor = usePlayerColors(e);
  if (e.loadouts === 0) {
    return (
      <Section title="Economy & possession">
        <EmptyState title="No Operator/Odin loadouts in this filter">
          Acquisition, carriers and possession appear once the team holds an Operator or Odin at freeze-time end.
        </EmptyState>
      </Section>
    );
  }
  return (
    <div className="flex flex-col gap-3">
      <div className="grid gap-3 lg:grid-cols-12">
        <EconomySection e={e} className="lg:col-span-4" />
        <CarriersByPlayer e={e} playerColor={playerColor} className="lg:col-span-5" />
        <CarriersByAgent e={e} className="lg:col-span-3" />
      </div>
      <PossessionTimeline e={e} playerColor={playerColor} />
    </div>
  );
}

function WinRow({ label, f, color }: { label: string; f: Frac; color: string }) {
  return (
    <div className="grid grid-cols-[92px_1fr_44px_52px] items-center gap-3">
      <span className="text-[12px] text-fg-2">{label}</span>
      <Bar pct={f.d ? f.pct : 0} color={color} height={6} />
      <span className="num text-right text-[13px] text-fg">{f.d ? `${f.pct.toFixed(0)}%` : "—"}</span>
      <span className="num text-right text-[11px] text-fg-3">
        {f.n}/{f.d}
      </span>
    </div>
  );
}

function EconomySection({ e, className }: { e: Economy; className?: string }) {
  const wOp = e.round_win_rate_with_op;
  const wNo = e.round_win_rate_without_op;
  const delta = wOp.d && wNo.d ? wOp.pct - wNo.pct : null;
  return (
    <Section
      title="Economy & possession"
      meta={
        <span className="num">
          {e.loadouts} loadouts · Op {e.weapon_split.operator.pct.toFixed(0)}% / Odin {e.weapon_split.odin.pct.toFixed(0)}%
        </span>
      }
      className={className}
      bodyClassName="px-3.5 py-3"
    >
      <div className="label mb-2 text-[11px]">Acquisition</div>
      <div className="flex h-2 gap-px" role="img" aria-label="Acquisition source split">
        {ACQUISITION_ORDER.map((k) =>
          e.acquisition[k].n > 0 ? (
            <div
              key={k}
              title={`${ACQUISITION_LABEL[k]}: ${e.acquisition[k].text} (${e.acquisition[k].pct}%)`}
              style={{ flex: e.acquisition[k].n, background: ACQUISITION_COLOR[k] }}
            />
          ) : null,
        )}
      </div>
      <ul className="mt-2.5 grid grid-cols-2 gap-x-5 gap-y-1 text-[12px]">
        {ACQUISITION_ORDER.map((k) => (
          <li key={k} className="flex items-center justify-between gap-2">
            <span className="flex min-w-0 items-center gap-1.5 text-fg-2">
              <span className="h-2 w-2 shrink-0 rounded-[1px]" style={{ background: ACQUISITION_COLOR[k] }} aria-hidden />
              <span className="truncate">{ACQUISITION_LABEL[k]}</span>
            </span>
            <span className="num shrink-0 text-fg-3">
              <span className="text-fg">{e.acquisition[k].pct.toFixed(0)}%</span> {e.acquisition[k].n}
            </span>
          </li>
        ))}
      </ul>

      <div className="hair-t mt-3.5 pt-3">
        <div className="mb-2 flex items-baseline justify-between">
          <span className="label text-[11px]">Round win rate</span>
          {delta !== null && (
            <span className="num text-[11px] text-fg-3">
              Δ <span className={delta >= 0 ? "text-c9" : "text-fg-2"}>{delta >= 0 ? "+" : ""}{delta.toFixed(0)} pts</span> with Op
            </span>
          )}
        </div>
        <div className="flex flex-col gap-1.5">
          <WinRow label="With Op" f={wOp} color="var(--color-c9)" />
          <WinRow label="Without Op" f={wNo} color="var(--color-fg-3)" />
        </div>
      </div>
    </Section>
  );
}

function CarriersByPlayer({ e, playerColor, className }: { e: Economy; playerColor: Map<string, string>; className?: string }) {
  return (
    <Section title="Carriers · player" meta={<span className="num">share of {e.loadouts} loadouts</span>} className={className}>
      <table className="w-full text-[12px]">
        <thead>
          <tr className="text-left text-fg-4">
            <th className="label py-2 pl-3.5 text-[10px] font-semibold">Player</th>
            <th className="label py-2 text-[10px] font-semibold">Agent</th>
            <th className="label py-2 text-[10px] font-semibold">Share</th>
            <th className="label py-2 text-right text-[10px] font-semibold">Rds</th>
            <th className="label py-2 text-right text-[10px] font-semibold">Op K</th>
            <th className="label py-2 pr-3.5 text-right text-[10px] font-semibold">Deaths</th>
          </tr>
        </thead>
        <tbody>
          {e.carriers_by_player.slice(0, 7).map((c) => {
            const ag = topEntry(c.agents);
            const extra = Object.keys(c.agents).length - 1;
            return (
              <tr key={c.player_id} className="border-t border-line">
                <td className="py-[7px] pl-3.5">
                  <span className="flex items-center gap-2 font-medium text-fg">
                    <span className="h-2 w-2 shrink-0 rounded-[1px]" style={{ background: playerColor.get(c.player_id) }} aria-hidden />
                    {c.name}
                  </span>
                </td>
                <td className="py-[7px] text-fg-2">
                  {ag ? title(ag[0]) : "—"}
                  {extra > 0 && <span className="num text-fg-4"> +{extra}</span>}
                </td>
                <td className="w-[30%] py-[7px] pr-3">
                  <div className="flex items-center gap-2">
                    <div className="flex-1">
                      <Bar pct={c.share.pct} height={3} />
                    </div>
                    <span className="num w-9 text-right text-fg">{c.share.pct.toFixed(0)}%</span>
                  </div>
                </td>
                <td className="num py-[7px] text-right text-fg-2">{c.rounds}</td>
                <td className="num py-[7px] text-right text-fg-2">{c.op_kills}</td>
                <td className="num py-[7px] pr-3.5 text-right text-fg-2">{c.holder_deaths}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </Section>
  );
}

function CarriersByAgent({ e, className }: { e: Economy; className?: string }) {
  return (
    <Section title="Carriers · agent" className={className}>
      <table className="w-full text-[12px]">
        <thead>
          <tr className="text-left text-fg-4">
            <th className="label py-2 pl-3.5 text-[10px] font-semibold">Agent</th>
            <th className="label py-2 text-[10px] font-semibold">Share</th>
            <th className="label py-2 pr-3.5 text-right text-[10px] font-semibold">Rds</th>
          </tr>
        </thead>
        <tbody>
          {e.carriers_by_agent.slice(0, 7).map((a) => (
            <tr key={a.agent} className="border-t border-line">
              <td className="py-[7px] pl-3.5 font-medium text-fg">{title(a.agent)}</td>
              <td className="w-[50%] py-[7px] pr-3">
                <div className="flex items-center gap-2">
                  <div className="flex-1">
                    <Bar pct={a.share.pct} height={3} />
                  </div>
                  <span className="num w-9 text-right text-fg">{a.share.pct.toFixed(0)}%</span>
                </div>
              </td>
              <td className="num py-[7px] pr-3.5 text-right text-fg-2">{a.rounds}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </Section>
  );
}

function PossessionTimeline({ e, playerColor }: { e: Economy; playerColor: Map<string, string> }) {
  const [hover, setHover] = useState<PossessionTimelineRow | null>(null);
  const rows = e.possession_timeline;
  const ps = e.possession_shifts;
  const groups = useMemo(() => {
    const out: { key: string; label: string; rows: PossessionTimelineRow[] }[] = [];
    for (const r of rows) {
      const last = out[out.length - 1];
      if (last && last.key === r.game_id) last.rows.push(r);
      else out.push({ key: r.game_id, label: `${title(r.map)}${r.started_at ? ` · ${r.started_at.slice(5, 10).replace("-", "/")}` : r.game_number ? ` G${r.game_number}` : ""}`, rows: [r] });
    }
    return out;
  }, [rows]);
  if (rows.length === 0) return null;

  return (
    <Section
      title="Possession shift timeline"
      meta="primary carrier per Operator/Odin round, chronological"
      right={
        <span className="num text-[11px] text-fg-3">
          <span className="text-fg">{ps.count}</span> shifts / {ps.of} transitions
        </span>
      }
      bodyClassName="px-3.5 pt-3 pb-2.5"
    >
      <div className="flex flex-wrap items-end gap-y-3" onMouseLeave={() => setHover(null)}>
        {groups.map((g, gi) => (
          <div key={g.key} className={`flex flex-col gap-1.5 ${gi > 0 ? "hair-l ml-2 pl-2" : ""}`}>
            <span className="font-display text-[11px] font-semibold tracking-[0.07em] whitespace-nowrap text-fg-3 uppercase">
              {g.label}
            </span>
            <div className="flex items-end gap-[2px]">
              {g.rows.map((r) => {
                const on = hover === r;
                return (
                  <button
                    key={`${r.game_id}-${r.round}`}
                    type="button"
                    onMouseEnter={() => setHover(r)}
                    onFocus={() => setHover(r)}
                    aria-label={`${title(r.map)} round ${r.round}: ${r.player_name}`}
                    className="relative flex w-[10px] flex-col items-center gap-[3px] focus:outline-none"
                  >
                    <span className={`h-1 w-1 rounded-full ${r.shift ? "bg-fg-2" : "bg-transparent"}`} aria-hidden />
                    <span
                      className="block h-6 w-full transition-opacity"
                      style={{
                        background: playerColor.get(r.player_id) ?? OTHER_COLOR,
                        opacity: hover && !on ? 0.4 : 1,
                        outline: on ? "1px solid #E6E9EF" : undefined,
                        outlineOffset: 1,
                      }}
                    />
                    <span className={`h-[2px] w-full ${r.won ? "bg-fg-2" : "bg-transparent"}`} aria-hidden />
                  </button>
                );
              })}
            </div>
          </div>
        ))}
      </div>

      <div className="hair-t mt-3 flex min-h-8 flex-wrap items-center justify-between gap-x-4 gap-y-1 pt-2 text-[11px]">
        <div className="min-w-0 text-fg-3">
          {hover ? (
            <span className="num">
              <span className="text-fg">{title(hover.map)}</span> R{hover.round} · {SIDE_LABEL[hover.side]} ·{" "}
              <span className="text-fg">{hover.player_name}</span> ({title(hover.agent)}) · {title(hover.weapon)} ·{" "}
              {hover.acquisition.replace("_", " ")} · {hover.op_kills} Op K ·{" "}
              <span className={hover.won ? "text-fg" : "text-fg-3"}>{hover.won ? "won" : "lost"}</span>
              {hover.shift && <span className="text-fg-2"> · shift ({hover.shift})</span>}
            </span>
          ) : (
            <span className="text-fg-4">Hover a round for details</span>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-3 text-fg-3">
          {e.carriers_by_player.slice(0, 5).map((c) => (
            <span key={c.player_id} className="flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-[1px]" style={{ background: playerColor.get(c.player_id) }} aria-hidden />
              {c.name}
            </span>
          ))}
          {e.carriers_by_player.length > 5 && (
            <span className="flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-[1px]" style={{ background: OTHER_COLOR }} aria-hidden />
              Other
            </span>
          )}
          <span className="text-fg-4">|</span>
          <span className="flex items-center gap-1.5">
            <span className="h-1 w-1 rounded-full bg-fg-2" aria-hidden /> carrier shift
          </span>
          <span className="flex items-center gap-1.5">
            <span className="h-[2px] w-2.5 bg-fg-2" aria-hidden /> round won
          </span>
        </div>
      </div>
    </Section>
  );
}
