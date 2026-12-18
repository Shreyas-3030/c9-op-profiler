import { useEffect, useState } from "react";
import { EconomyPanel } from "./components/EconomyPanel";
import { FilterBar } from "./components/FilterBar";
import { InsightCards } from "./components/InsightCards";
import { KpiStrip } from "./components/KpiStrip";
import { TacticalMap } from "./components/TacticalMap";
import { TimeWindowPanel } from "./components/TimeWindowPanel";
import { Badge, EmptyState, Spinner } from "./components/ui";
import { useDashboard, type Dashboard } from "./hooks/useDashboard";
import { API_BASE_URL } from "./lib/api";
import { title } from "./lib/format";

function Header({ d }: { d: Dashboard }) {
  const h = d.health;
  return (
    <header className="flex flex-wrap items-center justify-between gap-3 px-4 pt-4 pb-3 lg:px-5">
      <div className="flex items-center gap-3">
        <svg viewBox="0 0 32 32" className="h-9 w-9" aria-hidden>
          <rect width="32" height="32" rx="7" fill="#0b1220" stroke="rgb(0 174 239 / 0.4)" />
          <circle cx="16" cy="16" r="9" fill="none" stroke="#00AEEF" strokeWidth="2" />
          <path d="M16 4v6M16 22v6M4 16h6M22 16h6" stroke="#00AEEF" strokeWidth="2" />
          <circle cx="16" cy="16" r="2" fill="#FF4655" />
        </svg>
        <div>
          <h1 className="text-[15px] font-semibold tracking-wide text-slate-50">
            <span className="text-c9">C9</span> Operator Profiler
          </h1>
          <p className="text-[11px] tracking-wider text-slate-500 uppercase">
            VALORANT sniper tendencies · VCT Americas / Game Changers prep
          </p>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-2 text-[11px]">
        {h ? (
          <>
            <Badge tone={h.status === "ok" ? "ok" : "threat"}>{h.status === "ok" ? "● API online" : "● Data missing"}</Badge>
            {h.valid_series !== undefined && (
              <Badge>
                <span className="num">{h.valid_series}</span> valid series
              </Badge>
            )}
            <Badge title="Parsed series summaries in the local cache. Uncached series stream from the zstd feeds on demand.">
              <span className="num">{h.cached_series}</span> cached
            </Badge>
            <Badge>parser v{h.parser_version}</Badge>
          </>
        ) : (
          <Badge tone="warn">● Connecting to {API_BASE_URL}</Badge>
        )}
      </div>
    </header>
  );
}

function LoadingBar({ since }: { since: number | null }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 500);
    return () => window.clearInterval(t);
  }, []);
  const secs = since ? Math.max(0, (now - since) / 1000) : 0;
  return (
    <div className="panel relative flex items-center gap-3 overflow-hidden px-4 py-2.5 text-xs" role="status" aria-live="polite">
      <Spinner />
      <span className="text-slate-300">
        {secs < 2 ? "Building profile…" : "Streaming uncached series from GRID feeds. First load of a series can take a while."}
      </span>
      <span className="num ml-auto text-slate-500">{secs.toFixed(1)}s</span>
      <div className="absolute inset-x-0 bottom-0 h-[2px] overflow-hidden">
        <div className="animate-scan h-full w-1/4 bg-gradient-to-r from-transparent via-c9 to-transparent" />
      </div>
    </div>
  );
}

export default function App() {
  const d = useDashboard();
  const p = d.profile;
  const zeroOp = p !== null && p.sample.op_rounds === 0;

  return (
    <div className="mx-auto min-h-screen max-w-[1680px] pb-10">
      <Header d={d} />
      <FilterBar d={d} />

      <main className="flex flex-col gap-4 px-4 pt-4 lg:px-5">
        {d.bootError && (
          <div className="panel flex flex-wrap items-center justify-between gap-3 border-threat/40 px-4 py-3 text-sm">
            <span className="text-threat-soft">{d.bootError}</span>
            <button type="button" onClick={d.retry} className="rounded border border-threat/50 px-3 py-1 text-xs text-threat hover:bg-threat/10">
              Retry
            </button>
          </div>
        )}
        {d.loading && <LoadingBar since={d.loadingSince} />}
        {d.error && !d.loading && (
          <div className="panel flex items-center justify-between gap-3 border-threat/40 px-4 py-3 text-sm">
            <span className="text-threat-soft">Profile request failed: {d.error}</span>
            <button type="button" onClick={d.retry} className="rounded border border-threat/50 px-3 py-1 text-xs text-threat hover:bg-threat/10">
              Retry
            </button>
          </div>
        )}

        {!p && !d.error && !d.bootError && (
          <div className="panel">
            <EmptyState icon="◎" title="Loading scouting profile…">
              Pulling Operator/Odin tendencies for the selected team.
            </EmptyState>
          </div>
        )}

        {p && (
          <div className={`flex flex-col gap-4 transition-opacity ${d.loading ? "opacity-60" : ""}`}>
            <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
              <h2 className="text-xl font-semibold text-slate-50">{p.team.name}</h2>
              <span className="num text-xs text-slate-500">team #{p.team.team_id}</span>
              <span className="text-xs text-slate-400">
                {[
                  p.query.map_name && title(p.query.map_name),
                  p.query.side !== "all" && title(p.query.side),
                  p.query.weapon !== "both" && title(p.query.weapon),
                  p.query.patch && `patch ${p.query.patch}`,
                  p.query.time_window !== "all" && p.query.time_window,
                ]
                  .filter(Boolean)
                  .join(" · ") || "All maps · both sides · Operator + Odin"}
              </span>
            </div>

            <KpiStrip p={p} />

            {zeroOp && (
              <div className="panel border-warn/30">
                <EmptyState icon="∅" title="No Operator/Odin rounds for this filter combo">
                  {p.team.name} held no {p.query.weapon === "both" ? "Operator or Odin" : title(p.query.weapon)} at
                  freeze-time end in the <span className="num">{p.sample.total_rounds}</span> rounds matched (
                  <span className="num">{p.sample.total_series}</span> series). Try widening Side or Weapon, clearing
                  the Player/Agent filter, or raising Max series.
                  <div className="mt-3">
                    <button
                      type="button"
                      onClick={d.reset}
                      className="rounded border border-c9/50 px-3 py-1 text-xs text-c9 hover:bg-c9/10"
                    >
                      Reset filters
                    </button>
                  </div>
                </EmptyState>
              </div>
            )}

            <InsightCards insights={p.insights} mode={p.mode} team={p.team.name} />

            <div className="grid gap-4 2xl:grid-cols-[minmax(0,1.7fr)_minmax(0,1fr)]">
              <TacticalMap maps={p.maps} filterMap={d.filters.mapName} timeWindow={d.filters.timeWindow} qc={p.qc} />
              <TimeWindowPanel
                windows={p.time_windows}
                active={d.filters.timeWindow}
                onSelect={(w) => d.update("timeWindow", w)}
              />
            </div>

            <EconomyPanel e={p.economy} />

            <SeriesFooter d={d} />
          </div>
        )}
      </main>
    </div>
  );
}

function SeriesFooter({ d }: { d: Dashboard }) {
  const p = d.profile!;
  if (p.series.length === 0) return null;
  return (
    <details className="panel group px-4 py-3 text-xs">
      <summary className="panel-title cursor-pointer list-none text-[10px]">
        <span className="mr-1 inline-block transition group-open:rotate-90">▸</span>
        Evidence · {p.series.length} series in sample
      </summary>
      <ul className="mt-3 grid gap-1.5 md:grid-cols-2">
        {p.series.map((s) => (
          <li key={s.series_id} className="flex flex-wrap items-baseline gap-x-2 text-slate-400">
            <span className="num text-slate-500">{s.scheduled_start.slice(0, 10)}</span>
            <span className="text-slate-200">{s.teams}</span>
            <span className="text-slate-500">
              {s.event}
              {s.stage ? ` · ${s.stage}` : ""}
            </span>
            <span className="num text-slate-500">
              {s.games
                .map((g) => `${title(g.map)}${g.score ? ` ${g.score.team}-${g.score.opponent}` : ""}`)
                .join(", ")}
            </span>
          </li>
        ))}
      </ul>
    </details>
  );
}
