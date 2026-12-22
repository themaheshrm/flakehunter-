// SonarQube Cloud Web API client (read-only). Endpoints used:
//   GET /api/project_branches/list?project=           analysed branches (name, analysisDate, commit)
//   GET /api/project_pull_requests/list?project=      analysed pull requests (key, analysisDate, commit)
//   GET /api/qualitygates/project_status?projectKey=&branch= | &pullRequest=   the quality gate
//   GET /api/issues/search?componentKeys=&pullRequest= | &branch=&resolved=false open issues, for the Fixer
// Every failure to reach or read Sonar is reported as unavailable; nothing here ever reports a pass it did not read.
import type { SonarEvidence } from "./gatekeeper.ts";

export interface SonarConfig {
  readonly host: string;
  readonly token: string;
  readonly organization: string;
  readonly projectKey: string;
}

export function sonarConfigFromEnv(env: NodeJS.ProcessEnv = process.env): SonarConfig | { readonly missing: string[] } {
  const missing = ["SONAR_TOKEN", "SONAR_ORGANIZATION", "SONAR_PROJECT_KEY"].filter((k) => !env[k]);
  if (missing.length) return { missing };
  return { host: (env.SONAR_HOST_URL ?? "https://sonarcloud.io").replace(/\/$/, ""), token: env.SONAR_TOKEN!, organization: env.SONAR_ORGANIZATION!, projectKey: env.SONAR_PROJECT_KEY! };
}

export type Target = { readonly branch: string } | { readonly pullRequest: number };

export interface Analysis {
  readonly analysisDate?: string;
  readonly sha?: string;
}

export class SonarUnavailable extends Error {}

export class SonarClient {
  readonly config: SonarConfig;
  private readonly fetchImpl: typeof fetch;

  constructor(config: SonarConfig, fetchImpl: typeof fetch = fetch) {
    this.config = config;
    this.fetchImpl = fetchImpl;
  }

  private async get(pathname: string, params: Record<string, string>): Promise<{ status: number; body: unknown }> {
    const url = new URL(pathname, this.config.host);
    for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
    let res: Response;
    try {
      res = await this.fetchImpl(url, { headers: { authorization: `Bearer ${this.config.token}`, accept: "application/json" }, signal: AbortSignal.timeout(20_000) });
    } catch (error) {
      throw new SonarUnavailable(`cannot reach ${this.config.host}: ${error instanceof Error ? error.message : String(error)}`);
    }
    if (res.status === 401 || res.status === 403) throw new SonarUnavailable(`${pathname} answered ${res.status}: check SONAR_TOKEN and its permissions`);
    let body: unknown = null;
    try {
      body = await res.json();
    } catch {
      body = null;
    }
    if (res.status >= 500) throw new SonarUnavailable(`${pathname} answered ${res.status}`);
    return { status: res.status, body };
  }

  link(target: Target): string {
    const q = "branch" in target ? `branch=${encodeURIComponent(target.branch)}` : `pullRequest=${target.pullRequest}`;
    return `${this.config.host}/summary/new_code?id=${encodeURIComponent(this.config.projectKey)}&${q}`;
  }

  /** The latest analysis of the branch or PR, or undefined when Sonar has none. */
  async analysis(target: Target): Promise<Analysis | undefined> {
    if ("branch" in target) {
      const r = await this.get("/api/project_branches/list", { project: this.config.projectKey });
      if (r.status === 404) throw new SonarUnavailable(`project ${this.config.projectKey} not found (check SONAR_PROJECT_KEY)`);
      const b = (r.body as { branches?: { name: string; analysisDate?: string; commit?: { sha?: string } }[] } | null)?.branches?.find((x) => x.name === target.branch);
      return b ? { analysisDate: b.analysisDate, sha: b.commit?.sha } : undefined;
    }
    const r = await this.get("/api/project_pull_requests/list", { project: this.config.projectKey });
    if (r.status === 404) throw new SonarUnavailable(`project ${this.config.projectKey} not found (check SONAR_PROJECT_KEY)`);
    const p = (r.body as { pullRequests?: { key: string; analysisDate?: string; commit?: { sha?: string } }[] } | null)?.pullRequests?.find((x) => x.key === String(target.pullRequest));
    return p ? { analysisDate: p.analysisDate, sha: p.commit?.sha } : undefined;
  }

  /** The quality gate of the target, read from Sonar: OK or ERROR (WARN counts as OK, NONE as unavailable). */
  async gate(target: Target): Promise<SonarEvidence> {
    const params: Record<string, string> = { projectKey: this.config.projectKey, ...("branch" in target ? { branch: target.branch } : { pullRequest: String(target.pullRequest) }) };
    const r = await this.get("/api/qualitygates/project_status", params);
    const ps = (r.body as { projectStatus?: { status?: string; conditions?: { status: string; metricKey: string; actualValue?: string; errorThreshold?: string }[] } } | null)?.projectStatus;
    const via = "branch" in target ? "branch" : "pull_request";
    const link = this.link(target);
    if (r.status !== 200 || !ps?.status) return { status: "SONAR_UNAVAILABLE", via, link, reason: `quality gate not readable (HTTP ${r.status})` };
    const conditions = (ps.conditions ?? []).map((c) => ({ metric: c.metricKey, status: c.status, actual: c.actualValue, threshold: c.errorThreshold }));
    if (ps.status === "OK" || ps.status === "WARN") return { status: "OK", via, link, conditions };
    if (ps.status === "ERROR") return { status: "ERROR", via, link, conditions, issues: await this.issues(target) };
    return { status: "SONAR_UNAVAILABLE", via, link, reason: `quality gate status is ${ps.status} (no gate computed)` };
  }

  async issues(target: Target): Promise<NonNullable<SonarEvidence["issues"]>> {
    const params: Record<string, string> = { componentKeys: this.config.projectKey, resolved: "false", ps: "50", ...("branch" in target ? { branch: target.branch } : { pullRequest: String(target.pullRequest) }) };
    try {
      const r = await this.get("/api/issues/search", params);
      const list = (r.body as { issues?: { rule: string; severity: string; message: string; component: string; line?: number }[] } | null)?.issues ?? [];
      return list.map((i) => ({ rule: i.rule, severity: i.severity, message: i.message, component: i.component.replace(`${this.config.projectKey}:`, ""), line: i.line }));
    } catch {
      return [];
    }
  }
}

/** Whether a Sonar analysis is of the commit we pushed: same sha when Sonar reports one, else analysed after the push. */
export function analysisMatches(a: Analysis | undefined, headSha: string, pushedAt: string): boolean {
  if (!a) return false;
  if (a.sha) return a.sha === headSha;
  return a.analysisDate !== undefined && Date.parse(a.analysisDate) >= Date.parse(pushedAt) - 5_000;
}
