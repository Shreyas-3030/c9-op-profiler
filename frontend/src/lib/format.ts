import type { Acquisition, GridSide, ProfileQuery, TimeWindow } from "../types/api";

export const CLOUD9_VCT_ID = "79";
export const CLOUD9_GC_ID = "3429";
export const CLOUD9_IDS = new Set([CLOUD9_VCT_ID, CLOUD9_GC_ID]);

export const WINDOWS: readonly TimeWindow[] = ["0-20s", "20-40s", "40s+"] as const;

export const ACQUISITION_ORDER: readonly Acquisition[] = ["bought", "saved", "teammate_drop", "carried_pickup"];
export const ACQUISITION_LABEL: Record<Acquisition, string> = {
  bought: "Bought",
  saved: "Saved",
  teammate_drop: "Dropped by Teammate",
  carried_pickup: "Picked Up",
};
/** Categorical palette, validated (dataviz validator, dark mode, surface #0f172a). Fixed order. */
export const ACQUISITION_COLOR: Record<Acquisition, string> = {
  bought: "#0098D4",
  saved: "#D98A0B",
  teammate_drop: "#9B72E8",
  carried_pickup: "#22B35E",
};

export const SIDE_LABEL: Record<GridSide, string> = { defender: "Defense", attacker: "Attack" };

export function title(s: string | null | undefined): string {
  if (!s) return "—";
  return s.replace(/[_-]+/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
}

export function pct(v: number, digits = 1): string {
  return `${v.toFixed(digits)}%`;
}

export function topEntry(rec: Record<string, number | undefined>): [string, number] | null {
  let best: [string, number] | null = null;
  for (const [k, v] of Object.entries(rec)) {
    if (v !== undefined && (!best || v > best[1])) best = [k, v];
  }
  return best;
}

/** Human-readable filter scope, shared by the KPI strip and the copied brief. */
export function scopeLabel(q: ProfileQuery): string {
  return (
    [
      q.map_name && title(q.map_name),
      q.side !== "all" && title(q.side),
      q.weapon !== "both" && title(q.weapon),
      q.patch && `Patch ${q.patch}`,
      q.time_window !== "all" && q.time_window,
    ]
      .filter(Boolean)
      .join(" · ") || "All maps · both sides · Operator + Odin"
  );
}
