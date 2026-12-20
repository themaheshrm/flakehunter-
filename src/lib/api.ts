/**
 * Network clients. Two kinds of calls exist:
 *  1. The FlakeHunter FastAPI backend (/api, proxied by Vite in development).
 *     If it is not running the UI says so and stays in browser demo mode.
 *  2. GitHub's public REST API, used read-only and unauthenticated to look up
 *     public repository metadata when connecting a repository. No token is
 *     stored in the browser; authenticated GitHub access belongs to the backend.
 */
const API_BASE = (import.meta.env.VITE_API_BASE_URL as string | undefined) ?? "/api";

export class ApiError extends Error {
  constructor(message: string, public status: number) {
    super(message);
  }
}

async function getJson<T>(url: string, init?: RequestInit, timeoutMs = 6000): Promise<T> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { ...init, signal: ctrl.signal, headers: { Accept: "application/json", ...(init?.headers ?? {}) } });
    const ct = res.headers.get("content-type") ?? "";
    if (!res.ok) {
      let msg = res.statusText;
      if (ct.includes("json")) msg = ((await res.json()) as { message?: string; detail?: string }).message ?? msg;
      throw new ApiError(msg || `HTTP ${res.status}`, res.status);
    }
    if (!ct.includes("json")) throw new ApiError("Unexpected non-JSON response", res.status);
    return (await res.json()) as T;
  } catch (e) {
    if (e instanceof ApiError) throw e;
    if ((e as Error).name === "AbortError") throw new ApiError("Request timed out", 0);
    throw new ApiError((e as Error).message || "Network error", 0);
  } finally {
    clearTimeout(timer);
  }
}

/* ---------------- FlakeHunter backend ---------------- */

export interface BackendHealth {
  status: "ok";
  version: string;
  database: { connected: boolean; driver: string };
  integrations: {
    github: { configured: boolean };
    sonarqube: { configured: boolean; url: string | null };
    ai_model: { configured: boolean; model: string | null };
  };
  runner: { available: boolean };
}

export const backend = {
  health: () => getJson<BackendHealth>(`${API_BASE}/health`, undefined, 2500),
};

/* ---------------- GitHub (public, read-only) ---------------- */

export interface GithubRepo {
  id: number;
  name: string;
  full_name: string;
  html_url: string;
  description: string | null;
  language: string | null;
  default_branch: string;
  stargazers_count: number;
  private: boolean;
  owner: { login: string };
}

export function parseRepoUrl(input: string): { owner: string; name: string } | null {
  const s = input.trim().replace(/\.git$/, "").replace(/\/$/, "");
  const m = s.match(/^(?:https?:\/\/)?(?:www\.)?github\.com\/([\w.-]+)\/([\w.-]+)$/i) ?? s.match(/^([\w.-]+)\/([\w.-]+)$/);
  return m ? { owner: m[1], name: m[2] } : null;
}

export const github = {
  repo: (owner: string, name: string) => getJson<GithubRepo>(`https://api.github.com/repos/${owner}/${name}`, { headers: { Accept: "application/vnd.github+json" } }),
  branches: (owner: string, name: string) =>
    getJson<{ name: string }[]>(`https://api.github.com/repos/${owner}/${name}/branches?per_page=30`, { headers: { Accept: "application/vnd.github+json" } }),
};
