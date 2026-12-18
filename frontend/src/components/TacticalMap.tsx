import { useEffect, useMemo, useRef, useState, type MouseEvent } from "react";
import { minimapFor } from "../lib/minimaps";
import { SIDE_LABEL, title, topEntry } from "../lib/format";
import type { Hotspot, MapPoint, MapProfile, PointKind, ProfileQc, TimeWindowFilter } from "../types/api";
import { Badge, EmptyState, Panel } from "./ui";

/* ----------------------------------------------------------------------------
 * Coordinate system
 *   Data: normalised nx, ny in 0..1 (origin at GRID map.bounds.min; +x = East, +y = North).
 *   SVG:  plot square of S units; sx = nx * S, sy = (1 - ny) * S (so North is up).
 *   Grid: 10x10 tactical lattice, columns A-J (x), rows 1-10 (y, row 1 = South),
 *         identical to backend analytics.zone_label(), so pins line up with cells.
 * -------------------------------------------------------------------------- */
const S = 1000;
const PAD = 56;
const GRID = 10;
const COLS = "ABCDEFGHIJ".split("");
const sx = (nx: number) => nx * S;
const sy = (ny: number) => (1 - ny) * S;
const cellLabel = (nx: number, ny: number) =>
  `${COLS[Math.min(GRID - 1, Math.max(0, Math.floor(nx * GRID)))]}${Math.min(GRID, Math.max(1, Math.floor(ny * GRID) + 1))}`;

const KIND_STYLE: Partial<Record<PointKind, { color: string; label: string }>> = {
  setup: { color: "#7fd6f7", label: "Setup / anchor" },
  kill: { color: "#ff4655", label: "Op kill" },
  damage: { color: "#ff8a94", label: "Op damage" },
  ability: { color: "#b794f6", label: "Holder ability" },
};

type LayerKey = "density" | "points" | "pins";
const LAYERS: { key: LayerKey; label: string }[] = [
  { key: "density", label: "Density heatmap" },
  { key: "points", label: "Raw event points" },
  { key: "pins", label: "Hotspot pins" },
];

type Hover =
  | { type: "point"; p: MapPoint }
  | { type: "pin"; h: Hotspot; rank: number }
  | null;

export function TacticalMap({
  maps,
  filterMap,
  timeWindow,
  qc,
}: {
  maps: Record<string, MapProfile>;
  filterMap: string;
  timeWindow: TimeWindowFilter;
  qc: ProfileQc;
}) {
  const mapNames = useMemo(
    () => Object.keys(maps).sort((a, b) => maps[b].op_rounds - maps[a].op_rounds || a.localeCompare(b)),
    [maps],
  );
  const [tab, setTab] = useState<string>("");
  const current = filterMap && maps[filterMap] ? filterMap : mapNames.includes(tab) ? tab : (mapNames[0] ?? "");
  useEffect(() => {
    if (filterMap) setTab(filterMap);
  }, [filterMap]);

  const [layers, setLayers] = useState<Record<LayerKey, boolean>>({ density: true, points: true, pins: true });
  const [hover, setHover] = useState<Hover>(null);
  const [pinned, setPinned] = useState<number | null>(0);
  const [cursor, setCursor] = useState<{ nx: number; ny: number } | null>(null);
  const svgRef = useRef<SVGSVGElement>(null);

  const m = current ? maps[current] : undefined;
  useEffect(() => {
    setPinned(0);
    setHover(null);
  }, [current, timeWindow]);

  const density = useMemo(() => {
    if (!m) return { blobs: [] as { cx: number; cy: number; v: number }[], max: 0 };
    const g = m.heatmap.grid;
    const cell = S / g;
    let max = 0;
    const blobs: { cx: number; cy: number; v: number }[] = [];
    m.heatmap.cells.forEach((row, y) =>
      row.forEach((v, x) => {
        if (v <= 0) return;
        max = Math.max(max, v);
        // cells[y][x], y = 0 at bounds.min.y (South)
        blobs.push({ cx: (x + 0.5) * cell, cy: S - (y + 0.5) * cell, v });
      }),
    );
    return { blobs, max };
  }, [m]);

  const posQc = (current && qc.position_status_by_map[current]) || m?.position_qc || {};
  const clampedPts = m ? m.holder_points.filter((p) => p.clamped).length : 0;
  const softOob = posQc.soft_oob ?? 0;
  const invalid = posQc.invalid ?? 0;
  const bg = minimapFor(current);

  const toggle = (k: LayerKey) => setLayers((l) => ({ ...l, [k]: !l[k] }));
  const activePin = hover?.type === "pin" ? hover.rank : pinned;
  const selectedHotspot = m && activePin !== null ? m.hotspots[activePin] : undefined;

  const onMove = (e: MouseEvent<SVGSVGElement>) => {
    const svg = svgRef.current;
    if (!svg) return;
    const pt = svg.createSVGPoint();
    pt.x = e.clientX;
    pt.y = e.clientY;
    const ctm = svg.getScreenCTM();
    if (!ctm) return;
    const p = pt.matrixTransform(ctm.inverse());
    const nx = p.x / S;
    const ny = 1 - p.y / S;
    setCursor(nx >= 0 && nx <= 1 && ny >= 0 && ny <= 1 ? { nx, ny } : null);
  };

  return (
    <Panel
      title="Tactical heatmap"
      subtitle={
        <>
          Operator/Odin holder positions (setups, kills, damage, abilities)
          {timeWindow !== "all" && (
            <>
              {" "}· window <span className="num text-c9">{timeWindow}</span>
            </>
          )}
        </>
      }
      right={
        m && (
          <>
            {(softOob > 0 || invalid > 0 || clampedPts > 0) && (
              <Badge
                tone="warn"
                title={`${qc.position_rule}\n\nThis map: ${softOob} soft out-of-bounds (kept, clamped to edge), ${invalid} invalid (excluded). ${clampedPts} plotted points are clamped.`}
              >
                ⚠ Data QC · {clampedPts} clamped{invalid > 0 ? ` · ${invalid} excluded` : ""}
              </Badge>
            )}
            <Badge tone="neutral">
              <span className="num">{m.op_rounds}</span> Op rounds
            </Badge>
          </>
        )
      }
    >
      {mapNames.length === 0 || !m ? (
        <EmptyState title="No positional data for this filter">
          No Operator/Odin holder positions were recorded. Widen the filters to see the map.
        </EmptyState>
      ) : (
        <div className="flex flex-col gap-3">
          {/* Map tabs + layer toggles */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap gap-1" role="tablist" aria-label="Map">
              {mapNames.map((name) => (
                <button
                  key={name}
                  role="tab"
                  type="button"
                  aria-selected={name === current}
                  disabled={!!filterMap && name !== filterMap}
                  onClick={() => setTab(name)}
                  className={`rounded-md border px-2.5 py-1 text-xs font-medium transition disabled:opacity-30 ${
                    name === current
                      ? "border-c9/60 bg-c9/10 text-c9"
                      : "border-white/[0.07] text-slate-400 hover:border-white/20 hover:text-slate-200"
                  }`}
                >
                  {title(name)}
                  <span className="num ml-1.5 text-[10px] opacity-60">{maps[name].op_rounds}</span>
                </button>
              ))}
            </div>
            <div className="flex flex-wrap gap-1.5">
              {LAYERS.map((l) => (
                <label
                  key={l.key}
                  className={`flex cursor-pointer items-center gap-1.5 rounded-md border px-2 py-1 text-[11px] transition select-none ${
                    layers[l.key] ? "border-c9/40 text-slate-200" : "border-white/[0.07] text-slate-500"
                  }`}
                >
                  <input
                    type="checkbox"
                    className="h-3 w-3 accent-[#00AEEF]"
                    checked={layers[l.key]}
                    onChange={() => toggle(l.key)}
                  />
                  {l.label}
                </label>
              ))}
            </div>
          </div>

          <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_260px]">
            {/* Map canvas */}
            <div className="mx-auto w-full max-w-[720px]">
            <div className="relative aspect-square w-full">
              <svg
                ref={svgRef}
                viewBox={`${-PAD} ${-PAD} ${S + 2 * PAD} ${S + 2 * PAD}`}
                className="h-full w-full"
                onMouseMove={onMove}
                onMouseLeave={() => {
                  setCursor(null);
                  setHover(null);
                }}
                role="img"
                aria-label={`Tactical heatmap for ${title(current)}`}
              >
                <defs>
                  <filter id="heat-blur" x="-50%" y="-50%" width="200%" height="200%">
                    <feGaussianBlur stdDeviation="26" />
                  </filter>
                  <filter id="glow" x="-100%" y="-100%" width="300%" height="300%">
                    <feGaussianBlur stdDeviation="6" result="b" />
                    <feMerge>
                      <feMergeNode in="b" />
                      <feMergeNode in="SourceGraphic" />
                    </feMerge>
                  </filter>
                  <radialGradient id="heat-core">
                    <stop offset="0%" stopColor="#e0f7ff" />
                    <stop offset="35%" stopColor="#00AEEF" />
                    <stop offset="100%" stopColor="#00AEEF" stopOpacity="0" />
                  </radialGradient>
                  <pattern id="minor" width={S / 20} height={S / 20} patternUnits="userSpaceOnUse">
                    <path d={`M ${S / 20} 0 L 0 0 0 ${S / 20}`} fill="none" stroke="rgb(148 163 184 / 0.05)" strokeWidth="1" />
                  </pattern>
                  <clipPath id="plot-clip">
                    <rect x={0} y={0} width={S} height={S} />
                  </clipPath>
                </defs>

                {/* Layer 0: surface + (future) minimap background */}
                <rect x={0} y={0} width={S} height={S} fill="#080e1a" />
                {bg && (
                  <image
                    href={bg.src}
                    x={sx(bg.rect?.x0 ?? 0)}
                    y={sy(bg.rect?.y1 ?? 1)}
                    width={((bg.rect?.x1 ?? 1) - (bg.rect?.x0 ?? 0)) * S}
                    height={((bg.rect?.y1 ?? 1) - (bg.rect?.y0 ?? 0)) * S}
                    opacity={bg.opacity ?? 0.5}
                    preserveAspectRatio="none"
                    transform={bg.rotate ? `rotate(${bg.rotate} ${S / 2} ${S / 2})` : undefined}
                    clipPath="url(#plot-clip)"
                  />
                )}
                <rect x={0} y={0} width={S} height={S} fill="url(#minor)" />

                {/* Layer 1: tactical grid */}
                <g stroke="rgb(148 163 184 / 0.14)" strokeWidth={1}>
                  {Array.from({ length: GRID + 1 }, (_, i) => (
                    <g key={i}>
                      <line x1={(i * S) / GRID} y1={0} x2={(i * S) / GRID} y2={S} />
                      <line x1={0} y1={(i * S) / GRID} x2={S} y2={(i * S) / GRID} />
                    </g>
                  ))}
                </g>
                {/* thirds = compass sector boundaries used by the backend */}
                <g stroke="rgb(0 174 239 / 0.18)" strokeWidth={1.5} strokeDasharray="6 8">
                  <line x1={S / 3} y1={0} x2={S / 3} y2={S} />
                  <line x1={(2 * S) / 3} y1={0} x2={(2 * S) / 3} y2={S} />
                  <line x1={0} y1={S / 3} x2={S} y2={S / 3} />
                  <line x1={0} y1={(2 * S) / 3} x2={S} y2={(2 * S) / 3} />
                </g>
                <rect x={0} y={0} width={S} height={S} fill="none" stroke="rgb(148 163 184 / 0.35)" strokeWidth={1.5} />

                {/* axis labels */}
                <g className="num" fill="rgb(148 163 184 / 0.7)" fontSize={20} fontFamily="var(--font-mono)">
                  {COLS.map((c, i) => (
                    <g key={c}>
                      <text x={((i + 0.5) * S) / GRID} y={-14} textAnchor="middle">
                        {c}
                      </text>
                      <text x={((i + 0.5) * S) / GRID} y={S + 30} textAnchor="middle">
                        {c}
                      </text>
                    </g>
                  ))}
                  {Array.from({ length: GRID }, (_, j) => (
                    <g key={j}>
                      <text x={-16} y={S - (j + 0.5) * (S / GRID) + 7} textAnchor="end">
                        {j + 1}
                      </text>
                      <text x={S + 16} y={S - (j + 0.5) * (S / GRID) + 7} textAnchor="start">
                        {j + 1}
                      </text>
                    </g>
                  ))}
                </g>
                {/* compass */}
                <g fontSize={22} fontWeight={700} fill="#00AEEF" fontFamily="var(--font-sans)" letterSpacing={2}>
                  <text x={S / 2} y={-34} textAnchor="middle">
                    N
                  </text>
                  <text x={S / 2} y={S + 52} textAnchor="middle" fill="rgb(148 163 184 / 0.6)">
                    S
                  </text>
                  <text x={-44} y={S / 2 + 8} textAnchor="middle" fill="rgb(148 163 184 / 0.6)">
                    W
                  </text>
                  <text x={S + 44} y={S / 2 + 8} textAnchor="middle" fill="rgb(148 163 184 / 0.6)">
                    E
                  </text>
                </g>

                <g clipPath="url(#plot-clip)">
                  {/* Layer 2: density (single-hue sequential) */}
                  {layers.density && density.max > 0 && (
                    <g filter="url(#heat-blur)" style={{ mixBlendMode: "screen" }}>
                      {density.blobs.map((b, i) => {
                        const t = b.v / density.max;
                        return (
                          <circle
                            key={i}
                            cx={b.cx}
                            cy={b.cy}
                            r={(S / m.heatmap.grid) * (0.9 + 0.9 * t)}
                            fill="url(#heat-core)"
                            opacity={0.25 + 0.75 * t}
                          />
                        );
                      })}
                    </g>
                  )}

                  {/* hovered/pinned hotspot extent */}
                  {layers.pins && selectedHotspot && (
                    <rect
                      x={sx(selectedHotspot.extent.nx0)}
                      y={sy(selectedHotspot.extent.ny1)}
                      width={(selectedHotspot.extent.nx1 - selectedHotspot.extent.nx0) * S}
                      height={(selectedHotspot.extent.ny1 - selectedHotspot.extent.ny0) * S}
                      fill="rgb(255 70 85 / 0.06)"
                      stroke="#FF4655"
                      strokeOpacity={0.7}
                      strokeDasharray="10 6"
                      strokeWidth={2}
                      rx={4}
                    />
                  )}

                  {/* Layer 3: raw points */}
                  {layers.points &&
                    m.holder_points.map((p, i) => {
                      const st = KIND_STYLE[p.kind] ?? { color: "#94a3b8", label: p.kind };
                      const isHover = hover?.type === "point" && hover.p === p;
                      return (
                        <g key={i} onMouseEnter={() => setHover({ type: "point", p })} style={{ cursor: "crosshair" }}>
                          <circle cx={sx(p.nx)} cy={sy(p.ny)} r={14} fill="transparent" />
                          <circle
                            cx={sx(p.nx)}
                            cy={sy(p.ny)}
                            r={isHover ? 9 : 5.5}
                            fill={st.color}
                            fillOpacity={p.clamped ? 0.35 : 0.9}
                            stroke="#080e1a"
                            strokeWidth={2}
                            strokeDasharray={p.clamped ? "2 2" : undefined}
                          />
                        </g>
                      );
                    })}
                </g>

                {/* Layer 4: hotspot pins (outside clip so labels never get cut) */}
                {layers.pins &&
                  m.hotspots.map((h, i) => {
                    const x = sx(h.center.nx);
                    const y = sy(h.center.ny);
                    const on = activePin === i;
                    return (
                      <g
                        key={h.zone + i}
                        transform={`translate(${x} ${y})`}
                        onMouseEnter={() => setHover({ type: "pin", h, rank: i })}
                        onMouseLeave={() => setHover(null)}
                        onClick={() => setPinned(pinned === i ? null : i)}
                        style={{ cursor: "pointer" }}
                      >
                        {i === 0 && <circle r={9} fill="none" stroke="#FF4655" strokeWidth={2} className="pin-pulse" />}
                        <circle r={26} fill="transparent" />
                        <path
                          d="M0 -34 C -14 -34 -20 -24 -20 -16 C -20 -4 0 8 0 8 C 0 8 20 -4 20 -16 C 20 -24 14 -34 0 -34 Z"
                          fill={on ? "#FF4655" : "#0b1220"}
                          stroke="#FF4655"
                          strokeWidth={2.5}
                          filter={on ? "url(#glow)" : undefined}
                        />
                        <text
                          y={-11}
                          textAnchor="middle"
                          fontSize={16}
                          fontWeight={700}
                          fontFamily="var(--font-mono)"
                          fill={on ? "#0b1220" : "#FF4655"}
                        >
                          {i + 1}
                        </text>
                        <g transform="translate(26 -30)" opacity={on ? 1 : 0.85}>
                          <rect x={0} y={0} rx={4} width={h.zone.length * 12 + 62} height={26} fill="#0b1220" stroke="rgb(255 70 85 / 0.5)" />
                          <text x={8} y={18} fontSize={15} fontFamily="var(--font-mono)" fill="#e2e8f0" fontWeight={600}>
                            {h.zone}
                            <tspan fill="#ff8a94"> {h.round_share.pct.toFixed(0)}%</tspan>
                          </text>
                        </g>
                      </g>
                    );
                  })}
              </svg>

              {/* cursor readout */}
              <div className="pointer-events-none absolute top-1 left-1 rounded bg-ink-950/80 px-1.5 py-0.5 font-mono text-[10px] text-slate-400">
                {cursor ? `${cellLabel(cursor.nx, cursor.ny)} · ${cursor.nx.toFixed(2)}, ${cursor.ny.toFixed(2)}` : title(current)}
              </div>

              {/* point tooltip */}
              {hover?.type === "point" && (
                <PointTooltip p={hover.p} />
              )}
            </div>

                {layers.points && (
                  <div className="mt-1 flex flex-wrap justify-center gap-x-3 gap-y-1 px-2 py-1 text-[10px] text-slate-400">
                    {Object.entries(KIND_STYLE).map(([k, v]) => (
                      <span key={k} className="flex items-center gap-1">
                        <span className="h-2 w-2 rounded-full" style={{ background: v!.color }} />
                        {v!.label}
                      </span>
                    ))}
                  </div>
                )}
            </div>

            {/* Hotspot list + detail */}
            <aside className="flex flex-col gap-2">
              <div className="panel-title text-[10px]">Hotspots · % of map Op rounds</div>
              {m.hotspots.length === 0 && <p className="text-xs text-slate-500">No clusters for this map.</p>}
              {m.hotspots.map((h, i) => {
                const on = activePin === i;
                return (
                  <button
                    key={h.zone + i}
                    type="button"
                    onClick={() => setPinned(pinned === i ? null : i)}
                    onMouseEnter={() => setHover({ type: "pin", h, rank: i })}
                    onMouseLeave={() => setHover(null)}
                    className={`rounded-lg border px-2.5 py-2 text-left transition ${
                      on ? "border-threat/60 bg-threat/10" : "border-white/[0.06] bg-white/[0.02] hover:border-white/15"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="flex items-center gap-2">
                        <span
                          className={`num grid h-5 w-5 place-items-center rounded-full text-[10px] font-bold ${
                            on ? "bg-threat text-ink-950" : "border border-threat/60 text-threat"
                          }`}
                        >
                          {i + 1}
                        </span>
                        <span className="num text-sm font-semibold text-slate-100">{h.zone}</span>
                        <span className="text-[11px] text-slate-500">{h.sector}</span>
                      </span>
                      <span className="num text-sm text-slate-200">{h.round_share.pct.toFixed(1)}%</span>
                    </div>
                    <div className="num mt-0.5 pl-7 text-[11px] text-slate-500">
                      {h.round_share.n} / {h.round_share.d} rounds · {h.points} pts
                    </div>
                  </button>
                );
              })}
              {selectedHotspot && <HotspotDetail h={selectedHotspot} />}
            </aside>
          </div>
        </div>
      )}
    </Panel>
  );
}

function PointTooltip({ p }: { p: MapPoint }) {
  const left = p.nx > 0.6;
  const top = p.ny < 0.4;
  const st = KIND_STYLE[p.kind];
  // position in % of the full SVG box (plot is inset by PAD)
  const fx = ((PAD + p.nx * S) / (S + 2 * PAD)) * 100;
  const fy = ((PAD + (1 - p.ny) * S) / (S + 2 * PAD)) * 100;
  return (
    <div
      className="pointer-events-none absolute z-10 w-52 rounded-md border border-white/10 bg-ink-900/95 p-2.5 text-[11px] shadow-xl shadow-black/60"
      style={{
        left: `${fx}%`,
        top: `${fy}%`,
        transform: `translate(${left ? "calc(-100% - 12px)" : "12px"}, ${top ? "calc(-100% - 12px)" : "12px"})`,
      }}
    >
      <div className="flex items-center justify-between">
        <span className="flex items-center gap-1.5 font-semibold text-slate-100">
          <span className="h-2 w-2 rounded-full" style={{ background: st?.color }} />
          {st?.label ?? p.kind}
        </span>
        <span className="num text-c9">{cellLabel(p.nx, p.ny)}</span>
      </div>
      <dl className="num mt-1.5 grid grid-cols-[auto_1fr] gap-x-2 gap-y-0.5 text-slate-400">
        <dt>Player</dt>
        <dd className="text-slate-200">
          {p.player_name ?? "—"} {p.agent && <span className="text-slate-500">({title(p.agent)})</span>}
        </dd>
        <dt>Round</dt>
        <dd className="text-slate-200">
          R{p.round} · {p.side ? SIDE_LABEL[p.side] : "—"}
        </dd>
        <dt>Clock</dt>
        <dd className="text-slate-200">
          {p.elapsed !== null ? `${p.elapsed.toFixed(1)}s` : "—"} {p.window && <span className="text-slate-500">({p.window})</span>}
        </dd>
        <dt>Weapon</dt>
        <dd className="text-slate-200">{title(p.weapon)}</dd>
        {p.classification && (
          <>
            <dt>Setup</dt>
            <dd className={p.classification === "Aggressive Forward" ? "text-threat-soft" : "text-c9-soft"}>{p.classification}</dd>
          </>
        )}
      </dl>
      {p.clamped && <div className="mt-1.5 text-[10px] text-warn">Clamped to map edge (soft out-of-bounds)</div>}
    </div>
  );
}

function HotspotDetail({ h }: { h: Hotspot }) {
  const who = topEntry(h.players);
  const agent = topEntry(h.agents);
  const side = topEntry(h.sides as Record<string, number>);
  const classes = Object.entries(h.setup_classes);
  return (
    <div className="mt-1 rounded-lg border border-threat/30 bg-gradient-to-b from-threat/10 to-transparent p-3 text-[11px]">
      <div className="flex items-baseline justify-between">
        <span className="num text-lg font-bold text-slate-50">{h.zone}</span>
        <span className="text-xs text-threat-soft">{h.sector}</span>
      </div>
      <div className="num mt-0.5 text-slate-300">
        <span className="text-xl font-semibold text-slate-50">{h.round_share.pct.toFixed(1)}%</span>{" "}
        <span className="text-slate-500">
          ({h.round_share.n}/{h.round_share.d} rounds)
        </span>
      </div>
      <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-2 gap-y-0.5 text-slate-400">
        <dt>Peak window</dt>
        <dd className="num text-slate-200">{h.dominant_window ?? "—"}</dd>
        <dt>Main holder</dt>
        <dd className="text-slate-200">{who ? `${who[0]} (${who[1]})` : "—"}</dd>
        <dt>Agent</dt>
        <dd className="text-slate-200">{agent ? title(agent[0]) : "—"}</dd>
        <dt>Side</dt>
        <dd className="text-slate-200">{side ? `${SIDE_LABEL[side[0] as "attacker" | "defender"] ?? side[0]} (${side[1]})` : "—"}</dd>
        <dt>Centroid</dt>
        <dd className="num text-slate-200">
          {h.centroid.x.toFixed(2)}, {h.centroid.y.toFixed(2)}
        </dd>
      </dl>
      {classes.length > 0 && (
        <div className="mt-2 flex flex-wrap gap-1">
          {classes.map(([c, n]) => (
            <Badge key={c} tone={c === "Aggressive Forward" ? "threat" : c === "Passive / Anchor" ? "c9" : "neutral"}>
              {c} · {n}
            </Badge>
          ))}
        </div>
      )}
    </div>
  );
}
