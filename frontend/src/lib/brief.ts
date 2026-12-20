import type { ProfileResponse } from "../types/api";
import { WINDOWS, scopeLabel, title, topEntry } from "./format";

const RANK: Record<ProfileResponse["sample"]["confidence"], number> = { low: 0, medium: 1, high: 2 };
const CONF: Record<ProfileResponse["sample"]["confidence"], string> = {
  high: "High confidence",
  medium: "Medium confidence",
  low: "Low sample",
};

/**
 * Clean Markdown brief of the current view: filtered team/map summary plus every
 * tactical recommendation, ready to paste into a coach doc or Discord.
 */
export function buildBrief(p: ProfileResponse, ctx: { map: string; player?: string; agent?: string }): string {
  const self = p.mode === "self_scout";
  const s = p.sample;
  const out: string[] = [];

  out.push(`# ${p.team.name} — ${self ? "Self-scout brief" : "Anti-strat brief"}`);
  const scope = [scopeLabel(p.query), ctx.player && `Player: ${ctx.player}`, ctx.agent && `Agent: ${ctx.agent}`]
    .filter(Boolean)
    .join(" · ");
  out.push("", `**Scope:** ${scope}  `);
  out.push(
    `**Sample:** ${s.total_series} series · ${s.total_games} maps · ${s.total_rounds} rounds · ${CONF[s.confidence]} (${s.op_rounds} Op/Odin rounds)`,
  );

  // Summary
  out.push("", "## Summary");
  out.push(
    `- **Op/Odin presence:** ${s.op_round_rate.pct.toFixed(1)}% of rounds (${s.op_rounds}/${s.total_rounds}) · used in ${s.usage_rounds.pct}%`,
  );
  out.push(`- **Op rate def vs atk:** ${s.defense_op_rate.pct.toFixed(0)}% / ${s.attack_op_rate.pct.toFixed(0)}%`);
  const top = p.economy.carriers_by_player[0];
  if (top) {
    const agent = topEntry(top.agents)?.[0];
    out.push(
      `- **Top carrier:** ${top.name} — ${top.share.pct.toFixed(0)}% of loadouts${agent ? ` · ${title(agent)}` : ""} · ${top.op_kills} Op kills`,
    );
  }
  const ag = p.aggression.aggressive;
  if (ag.d) {
    const agPct = Math.round((100 * ag.n) / ag.d);
    out.push(`- **Defense posture:** Aggressive ${agPct}% / Passive ${100 - agPct}% (${ag.d} classified setups)`);
  }
  const tw = p.time_windows;
  if (tw["0-20s"].engagement_share.d) {
    const peak = WINDOWS.reduce((a, b) => (tw[b].engagement_share.n > tw[a].engagement_share.n ? b : a));
    out.push(
      `- **Round clock:** ${WINDOWS.map((w) => `${w.replace("-", "–")} ${tw[w].engagement_share.pct.toFixed(0)}%`).join(" · ")} (peak ${peak.replace("-", "–")})`,
    );
  }

  // Hotspots for the map currently on screen
  const m = ctx.map ? p.maps[ctx.map] : undefined;
  if (m && m.hotspots.length > 0) {
    const denom = m.hotspots[0].round_share.d;
    out.push("", `## Hotspots · ${title(ctx.map)}${denom ? ` (share of ${denom} Op rounds)` : ""}`);
    m.hotspots.forEach((h, i) => {
      out.push(`${i + 1}. ${h.callout?.name ?? `Zone ${h.cell}`} (${h.cell}) — ${h.round_share.pct.toFixed(0)}% (${h.round_share.n}/${h.round_share.d})`);
    });
  }

  // Recommendations
  const label = self ? "Adjustment" : "Counter";
  out.push("", `## ${self ? "Adjustments" : "Counters"}`);
  if (p.insights.length === 0) {
    out.push("_No rule fired for this filter._");
  } else {
    p.insights.forEach((ins, i) => {
      const thin = RANK[ins.confidence] < RANK[s.confidence] ? ` _(${ins.confidence} sample)_` : "";
      out.push(`${i + 1}. **${ins.title}**${thin} — ${ins.finding}`);
      out.push(`   - **${label}:** ${ins.recommendation}`);
    });
  }

  return out.join("\n") + "\n";
}
