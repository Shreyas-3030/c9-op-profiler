import { useMemo, useRef, useState, type MouseEvent } from "react";
import { mapMeta, nearestCallout, project, type MapMeta } from "../lib/minimaps";
import { SIDE_LABEL, title } from "../lib/format";
import type { Hotspot, MapPoint, MapProfile, PointKind, ProfileMode, ProfileQc, TimeWindowFilter } from "../types/api";
import { EmptyState } from "./ui";

/* ----------------------------------------------------------------------------
 * Frames
 *   "minimap": official VALORANT minimap. Points are projected from RAW world
 *              cm with Riot's transform (lib/minimaps.ts): u → right, v → down.
 *              Lattice columns A–J follow u, rows 1–10 run top → bottom.
 *   "bounds":  fallback for maps without artwork. u = nx, v = 1 - ny (North up);
 *              rows 1–10 run bottom → top, matching backend zone labels.
 *   SVG plot square is S units; (u, v) → (u * S, v * S).
 * -------------------------------------------------------------------------- */
const S = 1000;
const PAD = 26;
const GRID = 10;
const COLS = "ABCDEFGHIJ".split("");
const HEAT_BINS = 72;

type Frame = "minimap" | "bounds";
type LayerKey = "heat" | "points" | "pins" | "callouts" | "grid";
const LAYERS: { key: LayerKey; label: string }[] = [
  { key: "heat", label: "Heat" },
  { key: "points", label: "Points" },
  { key: "pins", label: "Pins" },
  { key: "callouts", label: "Callouts" },
  { key: "grid", label: "Grid" },
];

const KIND_STYLE: Partial<Record<PointKind, { color: string; label: string; ring?: boolean }>> = {
  setup: { color: "#00AEEF", label: "Setup" },
  kill: { color: "#F2F4F8", label: "Op kill" },
  damage: { color: "#A3ABB9", label: "Op damage", ring: true },
  ability: { color: "#6B7383", label: "Ability" },
};

const clamp01 = (n: number) => Math.min(1, Math.max(0, n));
const cellOf = (u: number, v: number, frame: Frame) => {
  const c = COLS[Math.min(GRID - 1, Math.max(0, Math.floor(u * GRID)))];
  const r = Math.min(GRID - 1, Math.max(0, Math.floor((frame === "minimap" ? v : 1 - v) * GRID)));
  return `${c}${r + 1}`;
};

function pointUV(p: MapPoint, mm: MapMeta | null): { u: number; v: number } {
  if (mm) return project(mm, p.x, p.y);
  return { u: p.nx, v: 1 - p.ny };
}

function hotspotUV(h: Hotspot, mm: MapMeta | null): { u: number; v: number } {
  if (mm) return project(mm, h.world?.x ?? h.center.x, h.world?.y ?? h.center.y);
  return { u: h.center.nx, v: 1 - h.center.ny };
}

/* ---------- label placement: greedy, deterministic, never off-canvas ---------- */
interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}
const overlap = (a: Box, b: Box, m = 4) =>
  a.x < b.x + b.w + m && a.x + a.w + m > b.x && a.y < b.y + b.h + m && a.y + a.h + m > b.y;
const inside = (b: Box) => b.x >= 2 && b.y >= 2 && b.x + b.w <= S - 2 && b.y + b.h <= S - 2;

const PIN_R = 13;
const LABEL_FS = 17;
const LABEL_H = 26;
const textW = (s: string, fs: number, mono = false) => s.length * fs * (mono ? 0.61 : 0.56);

interface PinLayout {
  h: Hotspot;
  i: number;
  x: number;
  y: number;
  label: Box;
  name: string;
  share: string;
}

function layoutPins(hotspots: Hotspot[], mm: MapMeta | null): PinLayout[] {
  const pins = hotspots.map((h, i) => {
    const { u, v } = hotspotUV(h, mm);
    return { h, i, x: clamp01(u) * S, y: clamp01(v) * S, u };
  });
  const taken: Box[] = pins.map((p) => ({ x: p.x - PIN_R, y: p.y - PIN_R, w: 2 * PIN_R, h: 2 * PIN_R }));
  return pins.map((p) => {
    const name = p.h.callout?.name ?? p.h.cell;
    const share = `${p.h.round_share.pct.toFixed(0)}%`;
    const w = 16 + textW(name, LABEL_FS) + 10 + textW(share, LABEL_FS - 1, true);
    const preferLeft = p.u > 0.78; // keep labels near the right edge from clipping
    const gap = PIN_R + 6;
    const right = { x: p.x + gap, y: p.y - LABEL_H / 2 };
    const left = { x: p.x - gap - w, y: p.y - LABEL_H / 2 };
    const sides = preferLeft ? [left, right] : [right, left];
    const candidates: Box[] = [];
    for (const dy of [0, -30, 30, -58, 58]) for (const s of sides) candidates.push({ x: s.x, y: s.y + dy, w, h: LABEL_H });
    const fit =
      candidates.find((c) => inside(c) && !taken.some((t) => overlap(c, t))) ??
      candidates.find((c) => inside(c)) ?? { ...sides[0], w, h: LABEL_H };
    const box = { ...fit, x: Math.min(S - w - 2, Math.max(2, fit.x)), y: Math.min(S - LABEL_H - 2, Math.max(2, fit.y)) };
    taken.push(box);
    return { h: p.h, i: p.i, x: p.x, y: p.y, label: box, name, share };
  });
}

type Hover = { p: MapPoint; u: number; v: number } | null;

export function TacticalMap({
  maps,
  mapNames,
  current,
  onTab,
  locked,
  focus,
  onFocus,
  hot,
  onHot,
  timeWindow,
  qc,
  mode,
}: {
  maps: Record<string, MapProfile>;
  mapNames: string[];
  current: string;
  onTab: (m: string) => void;
  locked: boolean;
  focus: number | null;
  onFocus: (i: number | null) => void;
  /** Hotspot hovered on the map or in the Hotspots list. */
  hot: number | null;
  onHot: (i: number | null) => void;
  timeWindow: TimeWindowFilter;
  qc: ProfileQc;
  mode: ProfileMode;
}) {
  const [layers, setLayers] = useState<Record<LayerKey, boolean>>({ heat: true, points: true, pins: true, callouts: true, grid: true });
  const [hover, setHover] = useState<Hover>(null);
  const [cursor, setCursor] = useState<{ u: number; v: number } | null>(null);
  const [brokenImg, setBrokenImg] = useState<Record<string, boolean>>({});
  const svgRef = useRef<SVGSVGElement>(null);

  const m = current ? maps[current] : undefined;
  const registered = mapMeta(current);
  const mm = registered && !brokenImg[current] ? registered : null;
  const frame: Frame = mm ? "minimap" : "bounds";
  const accent = mode === "self_scout" ? "#E5A00D" : "#FF4655";

  const pts = useMemo(() => (m ? m.holder_points.map((p) => ({ p, ...pointUV(p, mm) })) : []), [m, mm]);

  const heat = useMemo(() => {
    const bins = new Map<number, number>();
    for (const { u, v } of pts) {
      if (u < 0 || u > 1 || v < 0 || v > 1) continue;
      const k = Math.floor(v * HEAT_BINS) * HEAT_BINS + Math.floor(u * HEAT_BINS);
      bins.set(k, (bins.get(k) ?? 0) + 1);
    }
    return [...bins.entries()].map(([k, n]) => ({
      x: ((k % HEAT_BINS) + 0.5) * (S / HEAT_BINS),
      y: (Math.floor(k / HEAT_BINS) + 0.5) * (S / HEAT_BINS),
      n,
    }));
  }, [pts]);

  const pins = useMemo(() => (m ? layoutPins(m.hotspots, mm) : []), [m, mm]);

  const calloutLabels = useMemo(() => {
    if (!mm) return [];
    const blocked: Box[] = layers.pins ? pins.flatMap((p) => [p.label, { x: p.x - 18, y: p.y - 18, w: 36, h: 36 }]) : [];
    const out: { name: string; x: number; y: number }[] = [];
    for (const c of mm.callouts) {
      const { u, v } = project(mm, c.x, c.y);
      if (u < 0.02 || u > 0.98 || v < 0.02 || v > 0.98) continue;
      const name = c.name.replace(/^(Attacker|Defender) Spawn$/, "$1 Spawn");
      const w = textW(name.toUpperCase(), 13) + 4;
      const box = { x: u * S - w / 2, y: v * S - 9, w, h: 16 };
      if (!inside(box) || blocked.some((b) => overlap(box, b, 2))) continue;
      blocked.push(box);
      out.push({ name, x: u * S, y: v * S });
    }
    return out;
  }, [mm, pins, layers.pins]);

  const posQc = (current && qc.position_status_by_map[current]) || m?.position_qc || {};
  const softOob = posQc.soft_oob ?? 0;
  const invalid = posQc.invalid ?? 0;

  const onMove = (e: MouseEvent<SVGSVGElement>) => {
    const svg = svgRef.current;
    const ctm = svg?.getScreenCTM();
    if (!svg || !ctm) return;
    const pt = svg.createSVGPoint();
    pt.x = e.clientX;
    pt.y = e.clientY;
    const q = pt.matrixTransform(ctm.inverse());
    const u = q.x / S;
    const v = q.y / S;
    setCursor(u >= 0 && u <= 1 && v >= 0 && v <= 1 ? { u, v } : null);
  };

  const cursorText = (() => {
    if (!cursor) return null;
    const cell = cellOf(cursor.u, cursor.v, frame);
    if (!mm) return cell;
    // inverse Riot transform → world cm → nearest official callout
    const wx = (cursor.v - mm.yScalarToAdd) / mm.yMultiplier;
    const wy = (cursor.u - mm.xScalarToAdd) / mm.xMultiplier;
    const near = nearestCallout(mm, wx, wy);
    return near ? `${near.callout.name} · ${cell}` : cell;
  })();

  const focused = m && focus !== null ? m.hotspots[focus] : undefined;
  const focusExtent = (() => {
    if (!focused) return null;
    const e = focused.extent;
    return focused.frame === "minimap" && mm
      ? { x: e.nx0 * S, y: e.ny0 * S, w: (e.nx1 - e.nx0) * S, h: (e.ny1 - e.ny0) * S }
      : focused.frame === "bounds" && !mm
        ? { x: e.nx0 * S, y: (1 - e.ny1) * S, w: (e.nx1 - e.nx0) * S, h: (e.ny1 - e.ny0) * S }
        : null;
  })();

  return (
    <section className="surface flex min-w-0 flex-col">
      {/* Map header: tabs left, layer toggles right */}
      <header className="hair-b flex h-9 shrink-0 items-stretch justify-between gap-3 pr-3">
        <div role="tablist" aria-label="Map" className="flex min-w-0 items-stretch overflow-x-auto [scrollbar-width:none]">
          {mapNames.map((name) => {
            const on = name === current;
            return (
              <button
                key={name}
                role="tab"
                type="button"
                aria-selected={on}
                disabled={locked && !on}
                onClick={() => onTab(name)}
                className={`hair-r relative flex shrink-0 items-center gap-1.5 px-3 text-[12px] transition-colors disabled:opacity-30 ${
                  on ? "bg-raised text-fg" : "text-fg-3 hover:bg-raised/60 hover:text-fg-2"
                }`}
              >
                <span className="font-display text-[13px] font-semibold tracking-[0.06em] uppercase">{name}</span>
                <span className={`num text-[10px] ${on ? "text-c9" : "text-fg-3"}`}>{maps[name].op_rounds}</span>
                {on && <span className="absolute inset-x-0 bottom-[-1px] h-px bg-c9" aria-hidden />}
              </button>
            );
          })}
        </div>
        <div className="flex shrink-0 items-center gap-3" role="group" aria-label="Map layers">
          {LAYERS.map((l) => (
            <button
              key={l.key}
              type="button"
              aria-pressed={layers[l.key]}
              disabled={l.key === "callouts" && !mm}
              onClick={() => setLayers((s) => ({ ...s, [l.key]: !s[l.key] }))}
              className={`flex items-center gap-1.5 text-[11px] transition-colors disabled:opacity-30 ${
                layers[l.key] ? "text-fg-2" : "text-fg-4 hover:text-fg-3"
              }`}
            >
              <span className={`h-[7px] w-[7px] rounded-[1px] border ${layers[l.key] ? "border-c9 bg-c9" : "border-fg-4"}`} aria-hidden />
              {l.label}
            </button>
          ))}
        </div>
      </header>

      {!m ? (
        <EmptyState title="No positional data for this filter">
          No Operator/Odin holder positions were recorded. Widen the filters to see the map.
        </EmptyState>
      ) : (
        <div className="flex flex-1 flex-col bg-[#0B0D12]">
        <div className="flex flex-1 items-center justify-center px-2 pt-1">
          <div className="relative aspect-square w-full" style={{ maxWidth: "min(100%, calc(100vh - 262px))", minWidth: 320 }}>
            <svg
              ref={svgRef}
              viewBox={`${-PAD} ${-PAD} ${S + 2 * PAD} ${S + 2 * PAD}`}
              className="block h-full w-full select-none"
              onMouseMove={onMove}
              onMouseLeave={() => {
                setCursor(null);
                setHover(null);
              }}
              role="img"
              aria-label={`${title(current)} tactical map`}
            >
              <defs>
                {/* Minimap tone: desaturate + darken so telemetry reads first */}
                <filter id="mm-tone" colorInterpolationFilters="sRGB">
                  <feColorMatrix
                    type="matrix"
                    values="0.13 0.26 0.05 0 -0.045
                            0.14 0.28 0.06 0 -0.035
                            0.16 0.30 0.06 0 -0.005
                            0    0    0    1  0"
                  />
                </filter>
                {/* Density: accumulate alpha, blur, then map alpha → sequential cyan ramp */}
                <filter id="heat-ramp" x="-10%" y="-10%" width="120%" height="120%" colorInterpolationFilters="sRGB">
                  <feGaussianBlur stdDeviation="15" result="b" />
                  <feColorMatrix in="b" type="matrix" values="0 0 0 1 0  0 0 0 1 0  0 0 0 1 0  0 0 0 1 0" result="a" />
                  <feComponentTransfer in="a">
                    <feFuncR type="table" tableValues="0 0 0 0.05 0.55" />
                    <feFuncG type="table" tableValues="0 0.35 0.55 0.72 0.9" />
                    <feFuncB type="table" tableValues="0 0.55 0.82 0.94 1" />
                    <feFuncA type="table" tableValues="0 0.42 0.62 0.78 0.88" />
                  </feComponentTransfer>
                </filter>
                <clipPath id="plot-clip">
                  <rect x={0} y={0} width={S} height={S} />
                </clipPath>
              </defs>

              {/* surface */}
              <rect x={0} y={0} width={S} height={S} fill="#0B0D12" />
              {mm && (
                <image
                  href={mm.image}
                  x={0}
                  y={0}
                  width={S}
                  height={S}
                  preserveAspectRatio="none"
                  filter="url(#mm-tone)"
                  onError={() => setBrokenImg((b) => ({ ...b, [current]: true }))}
                />
              )}

              {/* tactical grid */}
              {(layers.grid || !mm) && (
                <g>
                  <g stroke={mm ? "rgb(255 255 255 / 0.035)" : "rgb(255 255 255 / 0.07)"} strokeWidth={1}>
                    {Array.from({ length: GRID + 1 }, (_, i) => (
                      <g key={i}>
                        <line x1={(i * S) / GRID} y1={0} x2={(i * S) / GRID} y2={S} />
                        <line x1={0} y1={(i * S) / GRID} x2={S} y2={(i * S) / GRID} />
                      </g>
                    ))}
                  </g>
                  <g fill="#454C59" fontSize={13} fontFamily="JetBrains Mono, monospace">
                    {COLS.map((c, i) => (
                      <text key={c} x={((i + 0.5) * S) / GRID} y={-10} textAnchor="middle">
                        {c}
                      </text>
                    ))}
                    {Array.from({ length: GRID }, (_, j) => (
                      <text key={j} x={-10} y={(frame === "minimap" ? j + 0.5 : GRID - j - 0.5) * (S / GRID) + 4.5} textAnchor="end">
                        {j + 1}
                      </text>
                    ))}
                  </g>
                </g>
              )}
              {!mm && (
                <g fontSize={13} fontFamily="Barlow Condensed, sans-serif" fontWeight={600} letterSpacing={1.5} fill="#6B7383">
                  <text x={S + 10} y={14}>N↑</text>
                </g>
              )}
              <rect x={0} y={0} width={S} height={S} fill="none" stroke="rgb(255 255 255 / 0.07)" />

              <g clipPath="url(#plot-clip)">
                {/* density */}
                {layers.heat && heat.length > 0 && (
                  <g filter="url(#heat-ramp)">
                    {heat.map((b, i) => (
                      <circle key={i} cx={b.x} cy={b.y} r={17} fill="#fff" fillOpacity={Math.min(0.85, 0.2 + 0.12 * b.n)} />
                    ))}
                  </g>
                )}

                {/* callouts */}
                {layers.callouts && mm && (
                  <g
                    fontSize={13}
                    fontFamily="Barlow Condensed, sans-serif"
                    fontWeight={600}
                    letterSpacing={0.8}
                    textAnchor="middle"
                    style={{ paintOrder: "stroke" }}
                    stroke="#0B0D12"
                    strokeWidth={3.5}
                    strokeLinejoin="round"
                    pointerEvents="none"
                  >
                    {calloutLabels.map((c) => (
                      <text key={c.name} x={c.x} y={c.y + 4.5} fill="#7A8394">
                        {c.name.toUpperCase()}
                      </text>
                    ))}
                  </g>
                )}

                {/* focused hotspot neighbourhood */}
                {layers.pins && focusExtent && (
                  <rect {...focusExtent} fill="none" stroke={accent} strokeOpacity={0.45} strokeDasharray="6 6" strokeWidth={1.5} />
                )}

                {/* raw points */}
                {layers.points &&
                  pts.map(({ p, u, v }, i) => {
                    const st = KIND_STYLE[p.kind] ?? { color: "#6B7383", label: p.kind };
                    const on = hover?.p === p;
                    return (
                      <g key={i} onMouseEnter={() => setHover({ p, u, v })} style={{ cursor: "crosshair" }}>
                        <circle cx={u * S} cy={v * S} r={11} fill="transparent" />
                        <circle
                          cx={u * S}
                          cy={v * S}
                          r={on ? 7 : st.ring ? 4.5 : 4}
                          fill={st.ring ? "none" : st.color}
                          stroke={st.ring ? st.color : "#0B0D12"}
                          strokeWidth={st.ring ? 1.6 : 1.5}
                          opacity={p.clamped && !mm ? 0.45 : 0.95}
                        />
                      </g>
                    );
                  })}
              </g>

              {/* hotspot pins (unclipped; labels are placed inside the plot) */}
              {layers.pins &&
                pins.map((pin) => {
                  const on = focus === pin.i;
                  const lit = hot === pin.i;
                  const r = lit ? PIN_R + 4 : PIN_R;
                  return (
                    <g
                      key={`${pin.h.zone}-${pin.i}`}
                      onClick={() => onFocus(on ? null : pin.i)}
                      onMouseEnter={() => onHot(pin.i)}
                      onMouseLeave={() => onHot(null)}
                      style={{ cursor: "pointer" }}
                      opacity={focus !== null && !on && !lit ? 0.72 : 1}
                    >
                      <line
                        x1={pin.x}
                        y1={pin.y}
                        x2={pin.label.x < pin.x ? pin.label.x + pin.label.w : pin.label.x}
                        y2={pin.label.y + LABEL_H / 2}
                        stroke={accent}
                        strokeOpacity={lit ? 0.9 : 0.5}
                        strokeWidth={lit ? 1.5 : 1}
                      />
                      <g>
                        <rect
                          x={pin.label.x}
                          y={pin.label.y}
                          width={pin.label.w}
                          height={LABEL_H}
                          rx={3}
                          fill="#10131A"
                          fillOpacity={0.94}
                          stroke={on || lit ? accent : "rgb(255 255 255 / 0.12)"}
                          strokeWidth={lit ? 1.5 : 1}
                        />
                        <text
                          x={pin.label.x + 8}
                          y={pin.label.y + 18}
                          fontSize={LABEL_FS}
                          fontFamily="Inter, sans-serif"
                          fontWeight={600}
                          fill="#E6E9EF"
                        >
                          {pin.name}
                          <tspan dx={8} fontFamily="JetBrains Mono, monospace" fontWeight={500} fontSize={LABEL_FS - 1} fill={accent}>
                            {pin.share}
                          </tspan>
                        </text>
                      </g>
                      <circle
                        cx={pin.x}
                        cy={pin.y}
                        r={r}
                        fill={on ? accent : "#0B0D12"}
                        stroke={accent}
                        strokeWidth={lit ? 2.5 : 2}
                        style={{ transition: "r 120ms ease-out" }}
                      />
                      <text
                        x={pin.x}
                        y={pin.y + (lit ? 6 : 5)}
                        textAnchor="middle"
                        fontSize={lit ? 17 : 14}
                        fontWeight={600}
                        fontFamily="JetBrains Mono, monospace"
                        fill={on ? "#0B0D12" : accent}
                      >
                        {pin.i + 1}
                      </text>
                    </g>
                  );
                })}
            </svg>

            {hover && <PointTooltip p={hover.p} u={hover.u} v={hover.v} frame={frame} mm={mm} />}
          </div>
        </div>

          {/* footer strip: cursor readout + data quality | legend */}
          <div className="hair-t flex h-8 shrink-0 items-center justify-between gap-3 px-3 text-[11px] text-fg-2">
            <div className="flex min-w-0 items-center gap-3">
              <span className="num w-44 truncate text-fg-2">
                {cursorText ?? <span className="text-fg-3">{frame === "minimap" ? "Hover map for callout" : "Tactical grid · bounds frame"}</span>}
              </span>
              {(softOob > 0 || invalid > 0) && (
                <span
                  className="flex items-center gap-1.5"
                  title={`${qc.position_rule}\n\n${current}: ${softOob} soft out-of-bounds positions (${mm ? "plotted at their true raw position on the minimap" : "clamped to the edge"}), ${invalid} invalid positions excluded.`}
                >
                  <span className="h-1.5 w-1.5 rounded-full bg-warn" aria-hidden />
                  <span className="num">
                    {invalid > 0 && <>{invalid} out-of-bounds excluded</>}
                    {invalid > 0 && softOob > 0 && " · "}
                    {softOob > 0 && <>{softOob} outside GRID bounds{mm ? "" : " (clamped)"}</>}
                  </span>
                </span>
              )}
              {timeWindow !== "all" && (
                <span className="num text-c9">window {timeWindow}</span>
              )}
            </div>
            {layers.points && (
              <div className="flex shrink-0 items-center gap-3">
                {Object.values(KIND_STYLE).map((k) => (
                  <span key={k!.label} className="flex items-center gap-1.5">
                    <span
                      className="h-[7px] w-[7px] rounded-full"
                      style={k!.ring ? { border: `1.5px solid ${k!.color}` } : { background: k!.color }}
                      aria-hidden
                    />
                    {k!.label}
                  </span>
                ))}
                <span className="num text-fg-3">{pts.length} pts</span>
              </div>
            )}
          </div>
        </div>
      )}
    </section>
  );
}

function PointTooltip({ p, u, v, frame, mm }: { p: MapPoint; u: number; v: number; frame: Frame; mm: MapMeta | null }) {
  const st = KIND_STYLE[p.kind];
  const fx = ((PAD + clamp01(u) * S) / (S + 2 * PAD)) * 100;
  const fy = ((PAD + clamp01(v) * S) / (S + 2 * PAD)) * 100;
  const near = mm ? nearestCallout(mm, p.x, p.y) : null;
  return (
    <div
      className="pointer-events-none absolute z-10 w-56 rounded-[4px] border border-line-strong bg-panel/97 px-3 py-2.5 text-[11px]"
      style={{
        left: `${fx}%`,
        top: `${fy}%`,
        transform: `translate(${u > 0.6 ? "calc(-100% - 12px)" : "12px"}, ${v > 0.6 ? "calc(-100% - 12px)" : "12px"})`,
      }}
    >
      <div className="flex items-center justify-between gap-2">
        <span className="flex items-center gap-1.5 font-semibold text-fg">
          <span className="h-1.5 w-1.5 rounded-full" style={{ background: st?.color }} aria-hidden />
          {st?.label ?? p.kind}
        </span>
        <span className="num text-fg-3">{cellOf(u, v, frame)}</span>
      </div>
      {near && <div className="mt-0.5 text-[12px] font-medium text-fg-2">{near.callout.name}</div>}
      <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-fg-3">
        <dt>Player</dt>
        <dd className="text-fg-2">
          {p.player_name ?? "—"}
          {p.agent && <span className="text-fg-3"> · {title(p.agent)}</span>}
        </dd>
        <dt>Round</dt>
        <dd className="num text-fg-2">
          R{p.round} · {p.side ? SIDE_LABEL[p.side] : "—"}
        </dd>
        <dt>Clock</dt>
        <dd className="num text-fg-2">
          {p.elapsed !== null ? `${p.elapsed.toFixed(1)}s` : "—"}
          {p.window && <span className="text-fg-3"> · {p.window}</span>}
        </dd>
        <dt>Weapon</dt>
        <dd className="text-fg-2">{title(p.weapon)}</dd>
        {p.classification && (
          <>
            <dt>Setup</dt>
            <dd className={p.classification === "Aggressive Forward" ? "text-threat" : "text-fg-2"}>{p.classification}</dd>
          </>
        )}
        <dt>World</dt>
        <dd className="num text-fg-3">
          {Math.round(p.x)}, {Math.round(p.y)}
        </dd>
      </dl>
    </div>
  );
}
