/**
 * Application state: a tiny external store persisted to localStorage.
 *
 * Persistence is what makes checkpoint recovery real in the browser demo:
 * every tick (and therefore every checkpoint) is written to storage, and on
 * load any run that was mid-flight is marked "interrupted" and can be resumed
 * from its last checkpoint. Server-side durable execution lives in /backend.
 */
import { useSyncExternalStore } from "react";
import type {
  ActivityEvent,
  AppNotification,
  Execution,
  Preferences,
  Repository,
  ScenarioKind,
  Settings,
  TestStatus,
} from "@/types";
import { buildDemoData, type AppData } from "@/data/demo";
import * as engine from "@/state/engine";
import { materialize } from "@/state/results";
import { uid } from "@/lib/rng";

export const STORAGE_KEY = "flakehunter:state:v1";
const SCHEMA_VERSION = 4;

export interface AppState extends AppData {
  schemaVersion: number;
  settings: Settings;
  prefs: Preferences;
  seededAt: number;
}

export const DEFAULT_SETTINGS: Settings = {
  maxAttempts: 3,
  minValidationRuns: 100,
  baselineRuns: 100,
  usdToInr: 88.5,
  model: "claude-sonnet-5-5",
  simulationSpeed: 1,
  autoOpenPr: true,
  qualityGateRequired: true,
};

const DEFAULT_PREFS: Preferences = {
  activeRepoId: "all",
  demoMode: true,
  sidebarCollapsed: false,
  testTableSort: { key: "failureRate", dir: "desc" },
};

export function engineConfig(s: Settings): engine.EngineConfig {
  return { baselineRuns: s.baselineRuns, validationRuns: s.minValidationRuns, maxAttempts: s.maxAttempts, model: s.model };
}

function freshState(settings = DEFAULT_SETTINGS, prefs = DEFAULT_PREFS, keepLive?: AppState): AppState {
  const now = Date.now();
  const demo = buildDemoData(now, engineConfig(settings));
  const liveRepos = keepLive?.repos.filter((r) => r.source !== "demo") ?? [];
  return {
    ...demo,
    repos: [...demo.repos, ...liveRepos],
    schemaVersion: SCHEMA_VERSION,
    settings,
    prefs,
    seededAt: now,
  };
}

function load(): AppState {
  if (typeof localStorage === "undefined") return freshState();
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return freshState();
    const parsed = JSON.parse(raw) as AppState;
    if (parsed.schemaVersion !== SCHEMA_VERSION) return freshState();
    const now = Date.now();
    return {
      ...parsed,
      settings: { ...DEFAULT_SETTINGS, ...parsed.settings },
      prefs: { ...DEFAULT_PREFS, ...parsed.prefs },
      executions: parsed.executions.map((e) => engine.recoverInterrupted(e, now)),
    };
  } catch {
    return freshState();
  }
}

let state: AppState = load();
const listeners = new Set<() => void>();
let persistTimer: number | undefined;
let persistenceDisabled = false;
export let lastPersistedAt: number | null = null;

function persist() {
  if (typeof localStorage === "undefined" || persistenceDisabled) return;
  window.clearTimeout(persistTimer);
  persistTimer = window.setTimeout(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
      lastPersistedAt = Date.now();
    } catch (err) {
      console.error("FlakeHunter: failed to persist state", err);
      notifyUi({ title: "Could not save workspace", detail: "Browser storage is full. Delete old executions or reset demo data in Settings.", tone: "bad", href: "/settings#data" });
    }
  }, 50);
}

/** Flush immediately (used before unload so checkpoints are not lost). */
export function flushPersist() {
  if (typeof localStorage === "undefined" || persistenceDisabled) return;
  window.clearTimeout(persistTimer);
  localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
}

/** Wipe persisted state and stop writing (used before a full reload). */
export function clearPersistedState() {
  persistenceDisabled = true;
  window.clearTimeout(persistTimer);
  localStorage.removeItem(STORAGE_KEY);
}

function setState(updater: (s: AppState) => AppState) {
  const next = updater(state);
  if (next === state) return;
  state = next;
  persist();
  listeners.forEach((l) => l());
}

export function getState() {
  return state;
}

function subscribe(l: () => void) {
  listeners.add(l);
  return () => listeners.delete(l);
}

/** Subscribe to a slice. Selectors must return stable references (raw slices or primitives). */
export function useAppState<T>(selector: (s: AppState) => T): T {
  return useSyncExternalStore(subscribe, () => selector(state), () => selector(state));
}

/* ------------------------------------------------------------------ */
/* Toast bridge (set by the UI layer so the store stays framework-free) */

type Notify = (n: { title: string; detail?: string; tone: AppNotification["tone"]; href?: string }) => void;
let notifyUi: Notify = () => {};
export function setToastBridge(fn: Notify) {
  notifyUi = fn;
}

function pushNotification(s: AppState, n: Omit<AppNotification, "id" | "at" | "read">): AppState {
  const item: AppNotification = { ...n, id: uid("n"), at: new Date().toISOString(), read: false };
  return { ...s, notifications: [item, ...s.notifications].slice(0, 50) };
}

function pushActivity(s: AppState, events: Omit<ActivityEvent, "id">[]): AppState {
  const items = events.map((e) => ({ ...e, id: uid("act") }));
  return { ...s, activity: [...items, ...s.activity].sort((a, b) => b.at.localeCompare(a.at)).slice(0, 200) };
}

function setTestStatus(s: AppState, testId: string, status: TestStatus): AppState {
  return { ...s, tests: s.tests.map((t) => (t.id === testId ? { ...t, status } : t)) };
}

function recomputeRepo(s: AppState, repoId: string): AppState {
  return {
    ...s,
    repos: s.repos.map((r) => {
      if (r.id !== repoId) return r;
      const rt = s.tests.filter((t) => t.repoId === r.id);
      const open = rt.filter((t) => t.status !== "verified");
      const failRate = open.reduce((sum, t) => sum + t.failures / t.executions, 0);
      return { ...r, flakyCount: open.length, healthScore: rt.length ? Math.max(0, Math.round(100 - failRate * 220 - open.length * 3)) : r.healthScore };
    }),
  };
}

/* ------------------------------------------------------------------ */
/* Engine tick                                                          */

export function tick(now = Date.now()) {
  const running = state.executions.filter((e) => e.status === "running");
  if (!running.length) return;
  setState((s) => {
    let next = s;
    for (const exec of running) {
      const test = s.tests.find((t) => t.id === exec.testId);
      const repo = s.repos.find((r) => r.id === exec.repoId);
      if (!test || !repo) continue;
      const cfg = { ...engineConfig(s.settings), maxAttempts: exec.maxAttempts };
      const advanced = engine.advance(exec, { test, repo, config: cfg, now });
      next = { ...next, executions: next.executions.map((e) => (e.id === exec.id ? advanced : e)) };

      // Reflect the pipeline stage on the test while it runs.
      const step = engine.currentStep(advanced);
      if (advanced.status === "running" && step) {
        const status: TestStatus = step.stage === "scout" || step.stage === "diagnosis" ? "investigating" : "fix_in_progress";
        if (test.status !== status) next = setTestStatus(next, test.id, status);
      }

      if (advanced.status === "completed" || advanced.status === "needs_review") {
        const prNumber = Math.max(0, ...next.prs.filter((p) => p.repoId === repo.id).map((p) => p.number)) + 1;
        const m = materialize({ exec: advanced, test, repo, prNumber, minValidationRuns: s.settings.minValidationRuns, model: s.settings.model, source: "simulated" });
        if (m.pr && !s.settings.autoOpenPr) m.pr.status = "draft";
        const finalExec = { ...advanced, resultFixId: m.fix.id, resultPrId: m.pr?.id ?? null };
        next = {
          ...next,
          executions: next.executions.map((e) => (e.id === exec.id ? finalExec : e)),
          fixes: [m.fix, ...next.fixes],
          prs: m.pr ? [m.pr, ...next.prs] : next.prs,
        };
        next = setTestStatus(next, test.id, m.testStatus);
        next = pushActivity(next, m.activity);
        next = recomputeRepo(next, repo.id);
        const ok = m.testStatus === "verified";
        const n = ok
          ? { title: "Fix verified — proof receipt ready", detail: `${test.suite} · ${m.pr ? `PR #${m.pr.number} (demo record)` : ""}`, tone: "ok" as const, href: `/receipts/${m.fix.id}` }
          : { title: "Needs human review", detail: `${test.suite} — ${advanced.attempts.length} repair attempts exhausted`, tone: "warn" as const, href: `/fixes/${m.fix.id}` };
        next = pushNotification(next, n);
        queueMicrotask(() => notifyUi(n));
      }
    }
    return next;
  });
}

/* ------------------------------------------------------------------ */
/* Actions                                                              */

export const actions = {
  startAnalysis(testId: string, scenario: ScenarioKind): string | null {
    const s = state;
    const test = s.tests.find((t) => t.id === testId);
    const repo = test && s.repos.find((r) => r.id === test.repoId);
    if (!test || !repo) return null;
    const active = s.executions.find((e) => e.testId === testId && (e.status === "running" || e.status === "paused"));
    if (active) return active.id;
    const id = `ex_${(1100 + s.executions.length).toString()}${Math.random().toString(36).slice(2, 5)}`;
    const exec = engine.createExecution({ id, test, repo, scenario, config: engineConfig(s.settings), now: Date.now() });
    setState((st) => {
      let next: AppState = { ...st, executions: [exec, ...st.executions] };
      next = setTestStatus(next, testId, "investigating");
      next = pushActivity(next, [{ at: exec.startedAt, agent: "system", title: "Simulated analysis started", detail: `${test.suite} on ${repo.name}`, repoId: repo.id, href: `/agents?run=${id}`, tone: "accent", source: "simulated" }]);
      return next;
    });
    return id;
  },
  pause(id: string) {
    setState((s) => ({ ...s, executions: s.executions.map((e) => (e.id === id ? engine.pause(e, Date.now()) : e)) }));
  },
  resume(id: string) {
    setState((s) => ({ ...s, executions: s.executions.map((e) => (e.id === id ? engine.resume(e, Date.now()) : e)) }));
  },
  stop(id: string) {
    setState((s) => {
      const exec = s.executions.find((e) => e.id === id);
      let next = { ...s, executions: s.executions.map((e) => (e.id === id ? engine.stop(e, Date.now()) : e)) };
      if (exec) next = setTestStatus(next, exec.testId, "detected");
      return next;
    });
  },
  resumeFromCheckpoint(id: string, checkpointId?: string) {
    setState((s) => ({ ...s, executions: s.executions.map((e) => (e.id === id ? engine.resumeFromCheckpoint(e, Date.now(), checkpointId) : e)) }));
  },
  /** Demo helper: mark a running execution as interrupted, as if the tab had crashed. */
  simulateCrash(id: string) {
    setState((s) => ({ ...s, executions: s.executions.map((e) => (e.id === id ? engine.recoverInterrupted(e, Date.now()) : e)) }));
  },
  deleteExecution(id: string) {
    setState((s) => ({ ...s, executions: s.executions.filter((e) => e.id !== id) }));
  },
  addRepository(repo: Repository) {
    setState((s) => {
      if (s.repos.some((r) => r.fullName.toLowerCase() === repo.fullName.toLowerCase())) return s;
      return pushActivity({ ...s, repos: [...s.repos, repo] }, [
        { at: new Date().toISOString(), agent: "github", title: "Repository connected", detail: `${repo.fullName} (public metadata, read-only)`, repoId: repo.id, href: `/repositories/${repo.id}`, tone: "neutral", source: "live" },
      ]);
    });
  },
  removeRepository(id: string) {
    setState((s) => ({
      ...s,
      repos: s.repos.filter((r) => r.id !== id),
      prefs: s.prefs.activeRepoId === id ? { ...s.prefs, activeRepoId: "all" } : s.prefs,
    }));
  },
  selectBranch(repoId: string, branch: string) {
    setState((s) => ({ ...s, repos: s.repos.map((r) => (r.id === repoId ? { ...r, selectedBranch: branch } : r)) }));
  },
  /** Simulated scan of a demo repository (re-reads existing demo detections). */
  simulateScan(repoId: string) {
    setState((s) => ({ ...s, repos: s.repos.map((r) => (r.id === repoId ? { ...r, lastScanStatus: "running" } : r)) }));
    window.setTimeout(() => {
      setState((s) => {
        const repo = s.repos.find((r) => r.id === repoId);
        if (!repo) return s;
        const flaky = s.tests.filter((t) => t.repoId === repoId && t.status !== "verified").length;
        const next = { ...s, repos: s.repos.map((r) => (r.id === repoId ? { ...r, lastScanStatus: flaky ? ("flaky_found" as const) : ("healthy" as const), lastScanAt: new Date().toISOString() } : r)) };
        const n = { title: `Scan complete — ${repo.name}`, detail: `${flaky} flaky test${flaky === 1 ? "" : "s"} open (simulated scan of demo data)`, tone: flaky ? ("warn" as const) : ("ok" as const), href: `/repositories/${repoId}` };
        queueMicrotask(() => notifyUi(n));
        return pushNotification(next, n);
      });
    }, 2600);
  },
  setTestQuarantined(testId: string, quarantined: boolean) {
    setState((s) => recomputeRepo(setTestStatus(s, testId, quarantined ? "quarantined" : "detected"), s.tests.find((t) => t.id === testId)?.repoId ?? ""));
  },
  setActiveRepo(id: string) {
    setState((s) => ({ ...s, prefs: { ...s.prefs, activeRepoId: id } }));
  },
  setPrefs(p: Partial<Preferences>) {
    setState((s) => ({ ...s, prefs: { ...s.prefs, ...p } }));
  },
  updateSettings(p: Partial<Settings>) {
    setState((s) => ({ ...s, settings: { ...s.settings, ...p } }));
  },
  markNotificationRead(id: string) {
    setState((s) => ({ ...s, notifications: s.notifications.map((n) => (n.id === id ? { ...n, read: true } : n)) }));
  },
  markAllNotificationsRead() {
    setState((s) => ({ ...s, notifications: s.notifications.map((n) => ({ ...n, read: true })) }));
  },
  resetDemo() {
    setState((s) => freshState(s.settings, { ...s.prefs, demoMode: true, activeRepoId: "all" }, s));
  },
};

export type Execs = Execution[];
