/**
 * DEMO DATA — 90 days of historical telemetry per demo repository, generated
 * deterministically. Used by Overview and Analytics charts while no backend
 * telemetry is connected.
 */
import { createRng, hashString } from "@/lib/rng";
import type { AgentId, RootCause } from "@/types";

export interface DailyMetric {
  date: string;
  repoId: string;
  runs: number;
  flakyFailures: number;
  fixesVerified: number;
  fixesRejected: number;
  costUsd: number;
  mttrHours: number | null;
  sonarNewIssues: number;
  qualityGatePassed: number;
  qualityGateFailed: number;
  agentRuns: Record<AgentId, number>;
  agentSuccess: Record<AgentId, number>;
}

const DAY = 86_400_000;

const REPO_PROFILE: Record<string, { volume: number; flake: number; improve: number }> = {
  repo_flaky_demo_app: { volume: 140, flake: 0.06, improve: 0.55 },
  repo_payments: { volume: 520, flake: 0.035, improve: 0.6 },
  repo_checkout: { volume: 380, flake: 0.045, improve: 0.45 },
  repo_notify: { volume: 210, flake: 0.05, improve: 0.25 },
};

export function buildDailyMetrics(now: number, repoIds: string[], days = 90): DailyMetric[] {
  const out: DailyMetric[] = [];
  for (const repoId of repoIds) {
    const p = REPO_PROFILE[repoId];
    if (!p) continue;
    const rng = createRng(hashString(repoId + "metrics"));
    for (let i = 0; i < days; i++) {
      const date = new Date(now - (days - 1 - i) * DAY).toISOString().slice(0, 10);
      const weekday = new Date(date).getUTCDay();
      const weekend = weekday === 0 || weekday === 6;
      const progress = i / (days - 1);
      const runs = Math.round(p.volume * (weekend ? 0.35 : 1) * (0.8 + rng() * 0.4));
      const rate = p.flake * (1 - p.improve * progress) * (0.75 + rng() * 0.5);
      const flakyFailures = Math.round(runs * rate);
      const repairs = weekend ? 0 : rng() < 0.35 ? 1 + Math.floor(rng() * 2) : 0;
      const verified = Math.round(repairs * (0.55 + progress * 0.3 + rng() * 0.1));
      const rejected = Math.max(0, repairs - verified);
      const agentRuns = {
        scout: weekend ? 1 : 2 + Math.floor(rng() * 4),
        diagnosis: repairs + (rng() < 0.3 ? 1 : 0),
        fixer: repairs + rejected,
        gatekeeper: repairs + rejected,
        sonarqube: repairs,
      };
      const agentSuccess = {
        scout: agentRuns.scout,
        diagnosis: Math.max(0, agentRuns.diagnosis - (rng() < 0.15 ? 1 : 0)),
        fixer: verified,
        gatekeeper: Math.max(0, agentRuns.gatekeeper - rejected),
        sonarqube: Math.max(0, agentRuns.sonarqube - (rng() < 0.2 ? 1 : 0)),
      };
      const qgFailed = agentRuns.sonarqube - agentSuccess.sonarqube;
      out.push({
        date,
        repoId,
        runs,
        flakyFailures,
        fixesVerified: verified,
        fixesRejected: rejected,
        costUsd: +(agentRuns.scout * 0.004 + agentRuns.diagnosis * 0.031 + agentRuns.fixer * 0.068 + rng() * 0.01).toFixed(3),
        mttrHours: verified ? +(30 - progress * 18 + rng() * 10).toFixed(1) : null,
        sonarNewIssues: qgFailed + (rng() < 0.1 ? 1 : 0),
        qualityGatePassed: agentSuccess.sonarqube,
        qualityGateFailed: qgFailed,
        agentRuns,
        agentSuccess,
      });
    }
  }
  return out;
}

export interface Aggregated {
  date: string;
  runs: number;
  flakyFailures: number;
  flakeRate: number;
  fixesVerified: number;
  fixesRejected: number;
  costUsd: number;
  mttrHours: number | null;
  sonarNewIssues: number;
  qualityGatePassed: number;
  qualityGateFailed: number;
  scout: number;
  diagnosis: number;
  fixer: number;
  gatekeeper: number;
  sonarqube: number;
}

export function aggregateByDate(rows: DailyMetric[]): Aggregated[] {
  const map = new Map<string, Aggregated & { _mttr: number[] }>();
  for (const r of rows) {
    let a = map.get(r.date);
    if (!a) {
      a = { date: r.date, runs: 0, flakyFailures: 0, flakeRate: 0, fixesVerified: 0, fixesRejected: 0, costUsd: 0, mttrHours: null, sonarNewIssues: 0, qualityGatePassed: 0, qualityGateFailed: 0, scout: 0, diagnosis: 0, fixer: 0, gatekeeper: 0, sonarqube: 0, _mttr: [] };
      map.set(r.date, a);
    }
    a.runs += r.runs;
    a.flakyFailures += r.flakyFailures;
    a.fixesVerified += r.fixesVerified;
    a.fixesRejected += r.fixesRejected;
    a.costUsd += r.costUsd;
    a.sonarNewIssues += r.sonarNewIssues;
    a.qualityGatePassed += r.qualityGatePassed;
    a.qualityGateFailed += r.qualityGateFailed;
    (Object.keys(r.agentRuns) as AgentId[]).forEach((k) => (a![k] += r.agentRuns[k]));
    if (r.mttrHours != null) a._mttr.push(r.mttrHours);
  }
  return [...map.values()]
    .sort((x, y) => x.date.localeCompare(y.date))
    .map(({ _mttr, ...a }) => ({
      ...a,
      costUsd: +a.costUsd.toFixed(3),
      flakeRate: a.runs ? a.flakyFailures / a.runs : 0,
      mttrHours: _mttr.length ? +(_mttr.reduce((s, x) => s + x, 0) / _mttr.length).toFixed(1) : null,
    }));
}

/** Group daily rows into weekly buckets (for denser charts). */
export function toWeekly(rows: Aggregated[]): Aggregated[] {
  const out: Aggregated[] = [];
  for (let i = 0; i < rows.length; i += 7) {
    const chunk = rows.slice(i, i + 7);
    const sum = (k: keyof Aggregated) => chunk.reduce((s, r) => s + ((r[k] as number) ?? 0), 0);
    const mttr = chunk.map((r) => r.mttrHours).filter((x): x is number => x != null);
    const runs = sum("runs");
    out.push({
      date: chunk[0].date,
      runs,
      flakyFailures: sum("flakyFailures"),
      flakeRate: runs ? sum("flakyFailures") / runs : 0,
      fixesVerified: sum("fixesVerified"),
      fixesRejected: sum("fixesRejected"),
      costUsd: +sum("costUsd").toFixed(3),
      mttrHours: mttr.length ? +(mttr.reduce((s, x) => s + x, 0) / mttr.length).toFixed(1) : null,
      sonarNewIssues: sum("sonarNewIssues"),
      qualityGatePassed: sum("qualityGatePassed"),
      qualityGateFailed: sum("qualityGateFailed"),
      scout: sum("scout"),
      diagnosis: sum("diagnosis"),
      fixer: sum("fixer"),
      gatekeeper: sum("gatekeeper"),
      sonarqube: sum("sonarqube"),
    });
  }
  return out;
}

export function rootCauseCounts(tests: { rootCause: RootCause }[]) {
  const counts: Partial<Record<RootCause, number>> = {};
  tests.forEach((t) => (counts[t.rootCause] = (counts[t.rootCause] ?? 0) + 1));
  return counts;
}
