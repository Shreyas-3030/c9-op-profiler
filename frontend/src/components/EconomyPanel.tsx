import { useMemo, useState } from "react";
import { ACQUISITION_COLOR, ACQUISITION_LABEL, ACQUISITION_ORDER, SIDE_LABEL, title, topEntry } from "../lib/format";
import type { Economy, PossessionTimelineRow } from "../types/api";
import { Bar, EmptyState, Panel } from "./ui";

/** Categorical player palette (validated, dark surface). Assigned by carrier rank, fixed order; 6th+ folds into Other. */
const PLAYER_COLORS = ["#0098D4", "#D98A0B", "#9B72E8", "#22B35E", "#D9579A"];
const OTHER_COLOR = "#64748b";

export function EconomyPanel({ e }: { e: Economy }) {
  const playerColor = useMemo(() => {
    const map = new Map<string, string>();
    e.carriers_by_player.forEach((c, i) => map.set(c.player_id, PLAYER_COLORS[i] ?? OTHER_COLOR));
    return map;
  }, [e.carriers_by_player]);

  if (e.loadouts === 0) {
    return (
      <Panel title="Economy & possession">
        <EmptyState icon="$" title="No Operator/Odin loadouts in this filter">
          Acquisition, carriers and possession appear once the team holds an Operator or Odin at freeze-time end.
        </EmptyState>
      </Panel>
    );
  }

  const wOp = e.round_win_rate_with_op;
  const wNo = e.round_win_rate_without_op;

  return (
    <Panel
      title="Economy & possession"
      subtitle={
        <>
          <span className="num">{e.loadouts}</span> freeze-end Operator/Odin loadouts ·{" "}
          <span className="num">
            Operator {e.weapon_split.operator.pct}% / Odin {e.weapon_split.odin.pct}%
          </span>
        </>
      }
    >
      <div className="grid gap-6 lg:grid-cols-2">
        {/* Acquisition */}
        <div>
          <h3 className="panel-title mb-2 text-[10px]">Acquisition source</h3>
          <div className="flex h-3 gap-[2px] overflow-hidden rounded" role="img" aria-label="Acquisition source split">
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
          <ul className="mt-3 grid grid-cols-2 gap-x-4 gap-y-1.5 text-xs">
            {ACQUISITION_ORDER.map((k) => (
              <li key={k} className="flex items-center justify-between gap-2">
                <span className="flex items-center gap-1.5 text-slate-300">
                  <span className="h-2.5 w-2.5 rounded-sm" style={{ background: ACQUISITION_COLOR[k] }} />
                  {ACQUISITION_LABEL[k]}
                </span>
                <span className="num text-slate-400">
                  <span className="text-slate-100">{e.acquisition[k].pct.toFixed(0)}%</span> · {e.acquisition[k].n}
                </span>
              </li>
            ))}
          </ul>
          <div className="mt-4 grid grid-cols-2 gap-2">
            <WinTile label="Round win · with Op" f={wOp} accent />
            <WinTile label="Round win · without Op" f={wNo} />
          </div>
        </div>

        {/* Carriers by agent */}
        <div>
          <h3 className="panel-title mb-2 text-[10px]">Carriers by agent</h3>
          <ul className="flex flex-col gap-2">
            {e.carriers_by_agent.slice(0, 6).map((a) => (
              <li key={a.agent}>
                <div className="flex justify-between text-xs">
                  <span className="text-slate-300">{title(a.agent)}</span>
                  <span className="num text-slate-400">
                    <span className="text-slate-100">{a.share.pct.toFixed(0)}%</span> · {a.rounds}
                  </span>
                </div>
                <div className="mt-1">
                  <Bar pct={a.share.pct} color="var(--color-c9)" />
                </div>
              </li>
            ))}
          </ul>
        </div>
      </div>

      {/* Carriers by player table */}
      <div className="mt-6">
        <h3 className="panel-title mb-2 text-[10px]">Carriers by player</h3>
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="border-b border-white/[0.06] text-left text-[10px] tracking-wider text-slate-500 uppercase">
                <th className="py-1.5 pr-3 font-medium">Player</th>
                <th className="py-1.5 pr-3 font-medium">Agent</th>
                <th className="w-[30%] py-1.5 pr-3 font-medium">Share of loadouts</th>
                <th className="py-1.5 pr-3 text-right font-medium">Rounds</th>
                <th className="py-1.5 pr-3 text-right font-medium">Op K</th>
                <th className="py-1.5 pr-3 text-right font-medium">Deaths</th>
                <th className="py-1.5 font-medium">Acquisition</th>
              </tr>
            </thead>
            <tbody>
              {e.carriers_by_player.map((c) => {
                const ag = topEntry(c.agents);
                return (
                  <tr key={c.player_id} className="border-b border-white/[0.04] last:border-0">
                    <td className="py-2 pr-3">
                      <span className="flex items-center gap-2 font-medium text-slate-100">
                        <span className="h-2 w-2 rounded-full" style={{ background: playerColor.get(c.player_id) }} />
                        {c.name}
                      </span>
                    </td>
                    <td className="py-2 pr-3 text-slate-400">
                      {ag ? title(ag[0]) : "—"}
                      {Object.keys(c.agents).length > 1 && (
                        <span className="text-slate-600"> +{Object.keys(c.agents).length - 1}</span>
                      )}
                    </td>
                    <td className="py-2 pr-3">
                      <div className="flex items-center gap-2">
                        <div className="flex-1">
                          <Bar pct={c.share.pct} color={playerColor.get(c.player_id) ?? OTHER_COLOR} />
                        </div>
                        <span className="num w-11 text-right text-slate-200">{c.share.pct.toFixed(0)}%</span>
                      </div>
                    </td>
                    <td className="num py-2 pr-3 text-right text-slate-300">{c.rounds}</td>
                    <td className="num py-2 pr-3 text-right text-slate-300">{c.op_kills}</td>
                    <td className="num py-2 pr-3 text-right text-slate-300">{c.holder_deaths}</td>
                    <td className="py-2">
                      <div className="flex h-2 w-24 gap-[2px] overflow-hidden rounded-sm">
                        {ACQUISITION_ORDER.map((k) => {
                          const n = c.acquisition[k] ?? 0;
                          return n > 0 ? (
                            <div
                              key={k}
                              title={`${ACQUISITION_LABEL[k]}: ${n}`}
                              style={{ flex: n, background: ACQUISITION_COLOR[k] }}
                            />
                          ) : null;
                        })}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      <PossessionTimeline e={e} playerColor={playerColor} />
    </Panel>
  );
}

function WinTile({ label, f, accent = false }: { label: string; f: Economy["round_win_rate_with_op"]; accent?: boolean }) {
  return (
    <div className={`rounded-lg border px-3 py-2 ${accent ? "border-c9/30 bg-c9/5" : "border-white/[0.06] bg-white/[0.02]"}`}>
      <div className="text-[10px] tracking-wider text-slate-500 uppercase">{label}</div>
      <div className="num mt-0.5 text-lg font-semibold text-slate-50">{f.d ? `${f.pct.toFixed(0)}%` : "—"}</div>
      <div className="num text-[11px] text-slate-500">
        {f.n}/{f.d}
      </div>
    </div>
  );
}

function PossessionTimeline({ e, playerColor }: { e: Economy; playerColor: Map<string, string> }) {
  const [hover, setHover] = useState<PossessionTimelineRow | null>(null);
  const rows = e.possession_timeline;
  const ps = e.possession_shifts;
  if (rows.length === 0) return null;

  return (
    <div className="mt-6">
      <div className="mb-2 flex items-baseline justify-between gap-2">
        <h3 className="panel-title text-[10px]">Possession timeline · primary carrier per Op round</h3>
        <span className="num text-[11px] text-slate-500">
          <span className="text-warn">{ps.count}</span> shifts in {ps.of} transitions
        </span>
      </div>
      <div className="flex flex-wrap items-end gap-y-3" onMouseLeave={() => setHover(null)}>
        {rows.map((r, i) => {
          const newGame = i === 0 || rows[i - 1].game_id !== r.game_id;
          return (
            <div key={`${r.game_id}-${r.round}-${i}`} className={`flex flex-col items-center ${newGame && i > 0 ? "ml-2.5" : "ml-[2px]"}`}>
              {newGame ? (
                <span className="mb-1 self-start text-[9px] whitespace-nowrap text-slate-500">
                  {title(r.map)}
                  {r.game_number ? ` G${r.game_number}` : ""}
                </span>
              ) : (
                <span className="mb-1 text-[9px] text-transparent">.</span>
              )}
              <button
                type="button"
                onMouseEnter={() => setHover(r)}
                onFocus={() => setHover(r)}
                aria-label={`Round ${r.round}: ${r.player_name}`}
                className="relative h-7 w-3 rounded-sm transition hover:scale-y-110 focus:outline-none focus-visible:ring-2 focus-visible:ring-c9"
                style={{
                  background: playerColor.get(r.player_id) ?? OTHER_COLOR,
                  opacity: hover && hover !== r ? 0.55 : 1,
                  boxShadow: r.won ? "inset 0 -3px 0 rgb(255 255 255 / 0.65)" : undefined,
                }}
              >
                {r.shift && <span className="absolute -top-1.5 left-1/2 h-1.5 w-1.5 -translate-x-1/2 rounded-full bg-warn" />}
              </button>
            </div>
          );
        })}
      </div>
      <div className="mt-2 flex min-h-5 flex-wrap items-center justify-between gap-2 text-[11px]">
        <div className="text-slate-400">
          {hover ? (
            <span className="num">
              <span className="text-slate-100">{title(hover.map)}</span> R{hover.round} · {SIDE_LABEL[hover.side]} ·{" "}
              <span className="text-slate-100">{hover.player_name}</span> ({title(hover.agent)}) · {title(hover.weapon)} ·{" "}
              {hover.acquisition.replace("_", " ")} · {hover.op_kills} Op K ·{" "}
              <span className={hover.won ? "text-emerald-300" : "text-threat-soft"}>{hover.won ? "won" : "lost"}</span>
              {hover.shift && <span className="text-warn"> · shift ({hover.shift})</span>}
            </span>
          ) : (
            <span className="text-slate-500">Hover a round for details</span>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-3 text-slate-500">
          {e.carriers_by_player.slice(0, 5).map((c) => (
            <span key={c.player_id} className="flex items-center gap-1">
              <span className="h-2 w-2 rounded-sm" style={{ background: playerColor.get(c.player_id) }} />
              {c.name}
            </span>
          ))}
          {e.carriers_by_player.length > 5 && (
            <span className="flex items-center gap-1">
              <span className="h-2 w-2 rounded-sm" style={{ background: OTHER_COLOR }} />
              Other
            </span>
          )}
          <span className="flex items-center gap-1">
            <span className="h-1.5 w-1.5 rounded-full bg-warn" /> shift
          </span>
          <span className="flex items-center gap-1">
            <span className="h-2 w-2 rounded-sm bg-slate-600 shadow-[inset_0_-2px_0_rgb(255_255_255/0.65)]" /> round won
          </span>
        </div>
      </div>
    </div>
  );
}
