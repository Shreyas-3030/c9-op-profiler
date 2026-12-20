import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { LowerDeck } from "./components/EconomyPanel";
import { TopBar } from "./components/FilterBar";
import { HotspotTable } from "./components/HotspotTable";
import { TacticalBrief } from "./components/InsightCards";
import { KpiStrip } from "./components/KpiStrip";
import { TacticalMap } from "./components/TacticalMap";
import { TimeWindowPanel } from "./components/TimeWindowPanel";
import { EmptyState, Spinner } from "./components/ui";
import { useDashboard, type Dashboard } from "./hooks/useDashboard";
import { buildBrief } from "./lib/brief";
import { title } from "./lib/format";
import type { ProfileResponse } from "./types/api";

function Notice({ tone, children, onRetry }: { tone: "threat" | "neutral"; children: ReactNode; onRetry?: () => void }) {
  return (
    <div className="surface relative flex items-center justify-between gap-3 overflow-hidden px-3.5 py-2 text-[12px]">
      <span className={`absolute inset-y-0 left-0 w-[2px] ${tone === "threat" ? "bg-threat" : "bg-c9"}`} aria-hidden />
      <span className="text-fg-2">{children}</span>
      {onRetry && (
        <button type="button" onClick={onRetry} className="btn-ghost">
          Retry
        </button>
      )}
    </div>
  );
}

function LoadingNote({ since }: { since: number | null }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 500);
    return () => window.clearInterval(t);
  }, []);
  const secs = since ? Math.max(0, (now - since) / 1000) : 0;
  if (secs < 2) return null;
  return (
    <Notice tone="neutral">
      <span className="inline-flex items-center gap-2">
        <Spinner />
        Streaming uncached series from GRID feeds. First load of a series can take a while.
        <span className="num text-fg-3">{secs.toFixed(1)}s</span>
      </span>
    </Notice>
  );
}

/** Map tab + focused/hovered hotspot, shared by the hero map and the coach rail. */
function useMapFocus(p: ProfileResponse | null, filterMap: string, timeWindow: string) {
  const maps = p?.maps;
  const mapNames = useMemo(
    () => (maps ? Object.keys(maps).sort((a, b) => maps[b].op_rounds - maps[a].op_rounds || a.localeCompare(b)) : []),
    [maps],
  );
  const [tab, setTab] = useState("");
  const current = filterMap && maps?.[filterMap] ? filterMap : mapNames.includes(tab) ? tab : (mapNames[0] ?? "");
  const [focus, setFocus] = useState<number | null>(0);
  const [hot, setHot] = useState<number | null>(null);
  useEffect(() => {
    setFocus(0);
    setHot(null);
  }, [current, timeWindow, p]);
  return { mapNames, current, setTab, focus, setFocus, hot, setHot };
}

export default function App() {
  const d = useDashboard();
  const p = d.profile;
  const mf = useMapFocus(p, d.filters.mapName, d.filters.timeWindow);

  return (
    <div className="min-h-screen">
      <TopBar d={d} />

      <main className="mx-auto flex max-w-[1760px] flex-col gap-3 px-4 pt-3 pb-8 lg:px-5">
        {d.bootError && (
          <Notice tone="threat" onRetry={d.retry}>
            {d.bootError}
          </Notice>
        )}
        {d.loading && <LoadingNote since={d.loadingSince} />}
        {d.error && !d.loading && (
          <Notice tone="threat" onRetry={d.retry}>
            Profile request failed: {d.error}
          </Notice>
        )}

        {!p && !d.error && !d.bootError && (
          <div className="surface">
            <EmptyState title="Loading scouting profile…">Pulling Operator/Odin tendencies for the selected team.</EmptyState>
          </div>
        )}

        {p && <Workspace d={d} p={p} mf={mf} />}
      </main>
    </div>
  );
}

function Workspace({ d, p, mf }: { d: Dashboard; p: ProfileResponse; mf: ReturnType<typeof useMapFocus> }) {
  const zeroOp = p.sample.op_rounds === 0;
  const { options, filters } = d;
  const getBrief = useCallback(
    () =>
      buildBrief(p, {
        map: mf.current,
        player: options?.players.find((x) => x.player_id === filters.playerId)?.name,
        agent: filters.agent ? title(options?.agents.find((a) => a.agent_id === filters.agent)?.name ?? filters.agent) : undefined,
      }),
    [p, mf.current, options, filters.playerId, filters.agent],
  );
  return (
    <div className={`flex flex-col gap-3 transition-opacity duration-200 ${d.loading ? "opacity-60" : ""}`}>
      <KpiStrip p={p} />

      {zeroOp && (
        <Notice tone="neutral" onRetry={d.reset}>
          {p.team.name} held no {p.query.weapon === "both" ? "Operator or Odin" : title(p.query.weapon)} at freeze-time end in{" "}
          <span className="num">{p.sample.total_rounds}</span> rounds (<span className="num">{p.sample.total_series}</span> series). Widen
          Side or Weapon, clear Player/Agent, or raise Max series.
        </Notice>
      )}

      {/* Above the fold: hero map (7) + coach rail (5) */}
      <div className="grid gap-3 lg:grid-cols-12">
        <div className="min-w-0 lg:col-span-7">
          <TacticalMap
            maps={p.maps}
            mapNames={mf.mapNames}
            current={mf.current}
            onTab={mf.setTab}
            locked={!!d.filters.mapName}
            focus={mf.focus}
            onFocus={mf.setFocus}
            hot={mf.hot}
            onHot={mf.setHot}
            timeWindow={d.filters.timeWindow}
            qc={p.qc}
            mode={p.mode}
          />
        </div>
        <div className="relative min-w-0 lg:col-span-5">
          <div className="flex flex-col gap-3 lg:absolute lg:inset-0">
            <TimeWindowPanel windows={p.time_windows} active={d.filters.timeWindow} onSelect={(w) => d.update("timeWindow", w)} />
            <HotspotTable
              map={mf.current}
              m={p.maps[mf.current]}
              focus={mf.focus}
              onFocus={mf.setFocus}
              hot={mf.hot}
              onHot={mf.setHot}
              mode={p.mode}
            />
            <TacticalBrief
              insights={p.insights}
              mode={p.mode}
              confidence={p.sample.confidence}
              opRounds={p.sample.op_rounds}
              getBrief={getBrief}
              className="min-h-[220px] flex-1"
            />
          </div>
        </div>
      </div>

      <LowerDeck e={p.economy} />

      <SeriesFooter p={p} />
    </div>
  );
}

function SeriesFooter({ p }: { p: ProfileResponse }) {
  if (p.series.length === 0) return null;
  return (
    <details className="surface group">
      <summary className="flex h-9 cursor-pointer list-none items-center gap-2 px-3.5 select-none">
        <svg width="8" height="8" viewBox="0 0 8 8" className="text-fg-3 transition-transform group-open:rotate-90" aria-hidden>
          <path d="M2 0l4 4-4 4z" fill="currentColor" />
        </svg>
        <span className="label text-fg-2">Sample evidence</span>
        <span className="num text-[11px] text-fg-3">{p.series.length} series</span>
      </summary>
      <ul className="hair-t grid gap-x-6 px-3.5 py-2.5 text-[12px] md:grid-cols-2">
        {p.series.map((s) => (
          <li key={s.series_id} className="flex min-w-0 items-baseline gap-3 py-1">
            <span className="num shrink-0 text-[11px] text-fg-3">{s.scheduled_start.slice(0, 10)}</span>
            <span className="shrink-0 text-fg">{s.teams}</span>
            <span className="truncate text-fg-3">
              {s.event}
              {s.stage ? ` · ${s.stage}` : ""}
            </span>
            <span className="num ml-auto shrink-0 text-[11px] text-fg-3">
              {s.games.map((g) => `${title(g.map)}${g.score ? ` ${g.score.team}–${g.score.opponent}` : ""}`).join(", ")}
            </span>
          </li>
        ))}
      </ul>
    </details>
  );
}
