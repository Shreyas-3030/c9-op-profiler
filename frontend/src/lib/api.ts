import type {
  ApiErrorBody,
  FiltersResponse,
  HealthResponse,
  ProfileParams,
  ProfileResponse,
} from "../types/api";

const RAW_BASE = import.meta.env.VITE_API_BASE_URL?.trim() || "http://127.0.0.1:8000";
export const API_BASE_URL = RAW_BASE.replace(/\/+$/, "");

export class ApiError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = "ApiError";
    this.status = status;
  }
}

type QueryValue = string | number | boolean | null | undefined;

function buildUrl(path: string, query?: Record<string, QueryValue>): string {
  const url = new URL(`${API_BASE_URL}${path}`);
  for (const [k, v] of Object.entries(query ?? {})) {
    if (v === undefined || v === null || v === "") continue;
    url.searchParams.set(k, String(v));
  }
  return url.toString();
}

function errorMessage(body: unknown, fallback: string): string {
  const detail = (body as Partial<ApiErrorBody> | null)?.detail;
  if (typeof detail === "string") return detail;
  if (Array.isArray(detail)) return detail.map((d) => `${d.loc.join(".")}: ${d.msg}`).join("; ");
  return fallback;
}

async function getJson<T>(path: string, query?: Record<string, QueryValue>, signal?: AbortSignal): Promise<T> {
  let res: Response;
  try {
    res = await fetch(buildUrl(path, query), { signal, headers: { Accept: "application/json" } });
  } catch (err) {
    if ((err as Error).name === "AbortError") throw err;
    throw new ApiError(0, `Cannot reach the backend at ${API_BASE_URL}. Is uvicorn running?`);
  }
  const body: unknown = await res.json().catch(() => null);
  if (!res.ok) throw new ApiError(res.status, errorMessage(body, `${res.status} ${res.statusText}`));
  return body as T;
}

export const api = {
  health: (signal?: AbortSignal) => getJson<HealthResponse>("/api/health", undefined, signal),
  filters: (teamId?: string, signal?: AbortSignal) =>
    getJson<FiltersResponse>("/api/filters", { team_id: teamId }, signal),
  profile: (params: ProfileParams, signal?: AbortSignal) =>
    getJson<ProfileResponse>("/api/profile", { ...params }, signal),
};

export function isAbort(err: unknown): boolean {
  return (err as Error | null)?.name === "AbortError";
}
