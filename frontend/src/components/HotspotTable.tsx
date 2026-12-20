import { SIDE_LABEL, title, topEntry } from "../lib/format";
import type { Hotspot, MapProfile, ProfileMode } from "../types/api";
import { Section } from "./ui";

export function HotspotTable({
  map,
  m,
  focus,
  onFocus,
  hot,
  onHot,
  mode,
}: {
  map: string;
  m: MapProfile | undefined;
  focus: number | null;
  onFocus: (i: number | null) => void;
  /** Hotspot hovered here or on the map pin. */
  hot: number | null;
  onHot: (i: number | null) => void;
  mode: ProfileMode;
}) {
  const accent = mode === "self_scout" ? "text-warn" : "text-threat";
  const hs = m?.hotspots ?? [];
  const denom = hs[0]?.round_share.d;
  return (
    <Section
      title={`Hotspots${map ? ` · ${title(map)}` : ""}`}
      meta={denom ? <span className="num">share of {denom} Op rounds</span> : undefined}
    >
      {hs.length === 0 ? (
        <p className="px-3.5 py-3 text-[12px] text-fg-3">No positional clusters for this map.</p>
      ) : (
        <table className="w-full text-[12px]" onMouseLeave={() => onHot(null)}>
          <thead className="sr-only">
            <tr>
              <th>Rank</th>
              <th>Callout</th>
              <th>Share</th>
              <th>Rounds</th>
            </tr>
          </thead>
          <tbody>
            {hs.map((h, i) => {
              const on = focus === i;
              return (
                <HotspotRow
                  key={`${h.zone}-${i}`}
                  h={h}
                  i={i}
                  on={on}
                  hot={hot === i}
                  accent={accent}
                  onClick={() => onFocus(on ? null : i)}
                  onHover={() => onHot(i)}
                />
              );
            })}
          </tbody>
        </table>
      )}
    </Section>
  );
}

function HotspotRow({
  h,
  i,
  on,
  hot,
  accent,
  onClick,
  onHover,
}: {
  h: Hotspot;
  i: number;
  on: boolean;
  hot: boolean;
  accent: string;
  onClick: () => void;
  onHover: () => void;
}) {
  return (
    <>
      <tr
        onClick={onClick}
        onMouseEnter={onHover}
        className={`cursor-pointer border-t border-line first:border-t-0 transition-colors ${on ? "bg-raised" : hot ? "bg-raised/60" : ""}`}
        aria-expanded={on}
      >
        <td className={`num w-8 py-[7px] pl-3.5 text-[11px] ${on || hot ? accent : "text-fg-3"}`}>{i + 1}</td>
        <td className="py-[7px]">
          <span className="font-medium text-fg">{h.callout?.name ?? `Zone ${h.cell}`}</span>
          <span className="num ml-2 text-[10px] text-fg-3">{h.cell}</span>
        </td>
        <td className="w-24 py-[7px]">
          <div className="flex items-center gap-2">
            <div className="h-[3px] flex-1 bg-white/[0.06]">
              <div className="h-full bg-c9" style={{ width: `${Math.min(100, h.round_share.pct)}%` }} />
            </div>
          </div>
        </td>
        <td className="num w-12 py-[7px] text-right text-fg">{h.round_share.pct.toFixed(0)}%</td>
        <td className="num w-16 py-[7px] pr-3.5 text-right text-[11px] text-fg-2">
          {h.round_share.n}/{h.round_share.d}
        </td>
      </tr>
      {on && (
        <tr className="bg-raised" onMouseEnter={onHover}>
          <td />
          <td colSpan={4} className="pt-0.5 pr-3.5 pb-2.5">
            <HotspotDetail h={h} />
          </td>
        </tr>
      )}
    </>
  );
}

function HotspotDetail({ h }: { h: Hotspot }) {
  const who = topEntry(h.players);
  const agent = topEntry(h.agents);
  const side = topEntry(h.sides as Record<string, number>);
  const agg = h.setup_classes["Aggressive Forward"] ?? 0;
  const pas = h.setup_classes["Passive / Anchor"] ?? 0;
  const items: [string, string][] = [
    ["Holder", who ? `${who[0]} · ${title(agent?.[0])}` : "—"],
    ["Side", side ? `${SIDE_LABEL[side[0] as "attacker" | "defender"] ?? side[0]} (${side[1]})` : "—"],
    ["Peak", h.dominant_window ?? "—"],
    ["Setups", agg + pas ? `${agg} agg · ${pas} pass` : "—"],
  ];
  return (
    <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-[11px]">
      {items.map(([k, v]) => (
        <div key={k} className="flex min-w-0 gap-2">
          <dt className="w-11 shrink-0 text-fg-3">{k}</dt>
          <dd className="num truncate text-fg-2">{v}</dd>
        </div>
      ))}
      {h.callout && (
        <div className="col-span-2 text-[10px] text-fg-3">
          <span className="num">{h.points}</span> logged positions · centroid <span className="num">{h.callout.distance_m} m</span> from the{" "}
          {h.callout.name} callout anchor
        </div>
      )}
    </dl>
  );
}
