// Night shift: Scout -> for each flaky test: Diagnose -> Fix -> Gatekeeper, in cycles until the deadline.
//
// One durable Omega workflow:  in ──▶ tick ──▶ out,  with a loop edge tick ──▶ tick (until output.content.done).
// The whole shift (phase, current test, attempts, spend) lives in the workflow's `shift` state channel; the tick tool
// returns the next state as an omegaCommand update, so every tick ends in a checkpoint that holds it. After a kill,
// `npm start` continues the same thread from the last checkpoint.
//
// Ticks are time-bounded (at least `tickMs` of work, or one LLM call, or one git push) because each Omega
// checkpoint stores the whole run record and gets slower as the run grows; a loop edge also allows at most 1000
// passes. A kill loses at most the tick in progress, whose work is then redone.
//
// Pacing: every pass takes at least hours*3600/950 s (pacing.ts). A pass that finishes early leaves `nextPassAt`
// in the checkpointed state and the next pass idles until then, so 1000 passes always cover the full shift, even
// when there is no work left; a kill during an idle wait resumes and waits only the rest.
import os from "node:os";
import path from "node:path";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { tool } from "@future-agi/omega-sdk";
import { workflowLoopEdge, type JsonObject } from "@future-agi/omega-core";
import { defineWorkflow, inputStep, outputStep, toolStep, workflowEdge } from "@future-agi/omega-core/framework";
import { diagnose, proposeFix, readTestSources } from "./agents.ts";
import { buildTestEvidence, type Diagnosis } from "./evidence.ts";
import { guardPatch, normalizeRelPath, type FixProposal } from "./fixer-guard.ts";
import { backoffMs, decide, findRegressions, requiredReruns, suitePassed, type SonarEvidence, type SuiteEvidence, type VerifyEvidence } from "./gatekeeper.ts";
import { closePr, commentPr, commitAll, createDraftPr, findOpenPr, forcePush, freshWorktree, markReady, removeWorktree, slugForTest } from "./git.ts";
import { Llm, type LlmSpend } from "./llm.ts";
import { idleWaitMs, minPassMs, nextPassAt, verifiedPr, type ReceiptFixInfo } from "./pacing.ts";
import { writeReceipt, type AttemptRecord, type FinalStatus } from "./receipt.ts";
import { appendEvent, appendRerun, readLog } from "./runlog.ts";
import { rerunSeed, seededShuffle } from "./shuffle.ts";
import { analysisMatches, SonarClient, sonarConfigFromEnv, SonarUnavailable, type Target } from "./sonar.ts";
import { summarize } from "./summary.ts";
import { discoverTestFiles, runTestsOnce } from "./test-runner.ts";

export const NIGHT_SHIFT_WORKFLOW_ID = "flakehunter-night-shift";
export const MAX_TICKS = 1000;

export interface NightShiftConfig {
  readonly scoutReruns: number;
  readonly maxAttempts: number;
  readonly budgetUsd: number;
  readonly model: string;
  readonly usdInrRate: number;
  readonly sonarMode: "auto" | "branch" | "pr";
  readonly sonarBranchWaitMinutes: number;
  readonly sonarTimeoutMinutes: number;
  readonly minFixConfidence: number;
  readonly baseBranch: string;
  readonly llmMaxRetries: number;
  /** Only work on tests whose id contains this text (for focused runs). */
  readonly only?: string;
}

export interface ShiftPaths {
  readonly repoRoot: string;
  readonly targetDir: string;
  readonly targetRel: string;
  readonly testDir: string;
  readonly runsDir: string;
  readonly receiptsDir: string;
  readonly logPath: string;
  readonly worktreesDir: string;
}

type Phase = "scout" | "triage" | "diagnose" | "fix" | "verify" | "suite" | "sonar" | "done";

interface SonarProgress {
  readonly cfgMissing?: string[];
  mode: "branch" | "pr";
  pushedAt: string;
  headSha: string;
  branchWaitUntil: string;
  giveUpAt: string;
  errors: number;
}

interface AttemptInProgress {
  startedAt: string;
  proposal: { decision: string; confidence: number; summary: string; reason: string };
  worktree: string;
  commit: string;
  diff: string;
  verify: VerifyEvidence;
  suite?: SuiteEvidence;
  sonarProgress?: SonarProgress;
  sonar?: SonarEvidence;
}

interface TestWork {
  testId: string;
  slug: string;
  file: string;
  name: string;
  startedAt: string;
  before: { failures: number; runs: number; rate: number; scoutRunId: string };
  requiredReruns: number;
  attempt: number;
  diagnosis?: Diagnosis;
  llmTries: number;
  transientFailures: number;
  retryAt?: string;
  llmCostUsd: number;
  llmCalls: number;
  feedback: string | null;
  attempts: AttemptRecord[];
  current?: AttemptInProgress;
  pr?: { number: number; url: string };
}

export interface ShiftState {
  version: 1;
  shiftId: string;
  startedAt: string;
  deadline: string;
  tickMs: number;
  /** Shortest pass (pacing.ts); absent in states from before pacing, then derived from startedAt/deadline. */
  minPassMs?: number;
  /** The next pass idles until this time (set when a pass starts). */
  nextPassAt?: string;
  ticks: number;
  cycle: number;
  phase: Phase;
  scout: { runId: string; planned: number; completed: number };
  baseline: Record<string, number>;
  queue: string[];
  handled: Record<string, { status: FinalStatus; receipt: string; at: string }>;
  spend: LlmSpend;
  budgetExhausted: boolean;
  work?: TestWork;
  doneReason?: string;
}

export interface ShiftDeps {
  readonly config: NightShiftConfig;
  readonly paths: ShiftPaths;
  readonly log: (message: string) => void;
}

const cap = (s: string, n = 4000) => (s.length > n ? `${s.slice(0, n)}\n...[truncated]` : s);
const nowIso = () => new Date().toISOString();
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, Math.max(0, ms)));

export function initialShiftState(input: { shiftId: string; startedAt: string; hours: number; scoutReruns: number }): ShiftState {
  const deadline = new Date(Date.parse(input.startedAt) + input.hours * 3_600_000).toISOString();
  return {
    version: 1,
    shiftId: input.shiftId,
    startedAt: input.startedAt,
    deadline,
    // At most ~900 ticks over the shift, never shorter than 30 s of work per tick.
    tickMs: Math.max(30_000, Math.ceil((input.hours * 3_600_000) / 900)),
    minPassMs: minPassMs(input.hours),
    ticks: 0,
    cycle: 1,
    phase: "scout",
    scout: { runId: `${input.shiftId}-c1-scout`, planned: input.scoutReruns, completed: 0 },
    baseline: {},
    queue: [],
    handled: {},
    spend: { usd: 0, inputTokens: 0, outputTokens: 0, totalTokens: 0, calls: 0 },
    budgetExhausted: false,
  };
}

// ------------------------------------------------------------------------------------------------ the tick

class Ticker {
  s: ShiftState;
  readonly deps: ShiftDeps;
  readonly llm: Llm;
  readonly tickEnd: number;
  checkpointNow = false;

  constructor(state: ShiftState, deps: ShiftDeps) {
    this.s = structuredClone(state);
    this.deps = deps;
    this.tickEnd = Date.now() + state.tickMs;
    this.llm = new Llm({ model: deps.config.model, budgetUsd: deps.config.budgetUsd, initialSpend: state.spend, maxRetries: deps.config.llmMaxRetries, log: deps.log });
  }

  log(m: string) {
    this.deps.log(m);
  }

  async event(kind: string, data?: unknown) {
    await appendEvent(this.deps.paths.logPath, { shiftId: this.s.shiftId, cycle: this.s.cycle, phase: this.s.phase, kind, ...(this.s.work ? { testId: this.s.work.testId } : {}), ...(data !== undefined ? { data } : {}) });
  }

  async run(): Promise<ShiftState> {
    this.s.ticks++;
    while (!this.checkpointNow && this.s.phase !== "done" && Date.now() < this.tickEnd) {
      if (Date.now() >= Date.parse(this.s.deadline)) {
        await this.timeUp();
        break;
      }
      try {
        await this.step();
      } catch (error) {
        // Never crash the shift: record the error, back off, and stay in the same phase.
        const message = error instanceof Error ? error.stack ?? error.message : String(error);
        this.log(`  error in ${this.s.phase}: ${message.split("\n")[0]}`);
        await this.event("step_error", { message: cap(message, 2000) });
        if (this.s.work) {
          this.s.work.transientFailures++;
          if (this.s.work.transientFailures > 6) {
            await this.finalize("NEEDS_HUMAN", `repeated errors in ${this.s.phase}: ${message.split("\n")[0]}`);
          } else {
            this.s.work.retryAt = new Date(Date.now() + backoffMs(this.s.work.transientFailures, 10_000, 600_000)).toISOString();
          }
        } else {
          await sleep(Math.min(30_000, this.tickEnd - Date.now()));
        }
        this.checkpointNow = true;
      }
    }
    this.s.spend = this.llm.spend();
    return this.s;
  }

  private async waitForRetry(): Promise<boolean> {
    const w = this.s.work;
    if (!w?.retryAt) return false;
    const until = Date.parse(w.retryAt);
    if (Date.now() >= until) {
      delete w.retryAt;
      return false;
    }
    await sleep(Math.min(until, this.tickEnd) - Date.now());
    return true;
  }

  private async step() {
    switch (this.s.phase) {
      case "scout":
        return this.scoutStep();
      case "triage":
        return this.triage();
      case "diagnose":
        if (await this.waitForRetry()) return;
        return this.diagnoseStep();
      case "fix":
        if (await this.waitForRetry()) return;
        return this.fixStep();
      case "verify":
        return this.verifyStep();
      case "suite":
        return this.suiteStep();
      case "sonar":
        if (await this.waitForRetry()) return;
        return this.sonarStep();
    }
  }

  // ---------------------------------------------------------------------------------------------- Scout

  private async scoutStep() {
    const { paths } = this.deps;
    const sc = this.s.scout;
    const rerun = sc.completed + 1;
    const files = await discoverTestFiles(paths.targetDir, paths.testDir);
    const seed = rerunSeed(sc.runId, rerun);
    const order = seededShuffle(files, seed);
    const startedAt = nowIso();
    const r = await runTestsOnce({ targetDir: paths.targetDir, files: order, timeoutMs: 60_000 });
    await appendRerun(paths.logPath, { runId: sc.runId, rerun, attempt: `${sc.runId}-${rerun}-${Date.now()}`, seed, order, exitCode: r.exitCode, timedOut: r.timedOut, startedAt, finishedAt: nowIso(), malformedLines: r.malformedLines, results: r.results, ...(r.results.length === 0 ? { stderrTail: r.stderrTail } : {}) });
    sc.completed = rerun;
    const failed = r.results.filter((x) => x.status === "fail").map((x) => x.name);
    this.log(`cycle ${this.s.cycle} scout ${rerun}/${sc.planned}  fail ${failed.length}${failed.length ? `  [${failed.join("; ")}]` : ""}`);
    if (sc.completed >= sc.planned) this.s.phase = "triage";
  }

  private async triage() {
    const { paths, config } = this.deps;
    const { lines } = await readLog(paths.logPath);
    const summary = summarize(lines, { runId: this.s.scout.runId, plannedReruns: this.s.scout.planned });
    await writeFile(path.join(paths.runsDir, `${this.s.scout.runId}-summary.json`), JSON.stringify(summary, null, 2) + "\n", "utf8");
    this.s.baseline = Object.fromEntries(summary.tests.map((t) => [t.testId, t.failureRate]));
    const flaky = summary.tests.filter((t) => t.classification === "flaky");
    const pending: { testId: string; pr: number; url: string }[] = [];
    for (const t of flaky) {
      const pr = await this.pendingPr(t.testId);
      if (pr) pending.push({ testId: t.testId, ...pr });
    }
    const pendingIds = new Set(pending.map((p) => p.testId));
    const todo = flaky.filter((t) => !this.s.handled[t.testId] && !pendingIds.has(t.testId) && (!config.only || t.testId.includes(config.only)));
    this.s.queue = this.s.budgetExhausted ? [] : todo.map((t) => t.testId);
    await this.event("triage", { scoutRunId: this.s.scout.runId, flaky: flaky.map((t) => ({ testId: t.testId, failures: t.failures, runs: t.runs })), pending, queue: this.s.queue, budgetExhausted: this.s.budgetExhausted });
    this.log(`cycle ${this.s.cycle} triage: ${flaky.length} flaky, ${this.s.queue.length} to work on${this.s.budgetExhausted ? " (LLM budget used up: scouting only)" : ""}`);
    for (const p of pending) this.log(`  ${p.testId}: fix pending in PR #${p.pr}`);
    this.checkpointNow = true;
    await this.nextTest();
  }

  /**
   * The open PR holding a VERIFIED fix for this test, from its Proof Receipt, confirmed open with GitHub. If GitHub
   * cannot be asked, the receipt's PR is still treated as pending (never redo a verified fix on a guess).
   */
  private async pendingPr(testId: string): Promise<{ pr: number; url: string } | undefined> {
    let receipt: ReceiptFixInfo | undefined;
    try {
      receipt = JSON.parse(await readFile(path.join(this.deps.paths.receiptsDir, `${slugForTest(testId)}.json`), "utf8")) as ReceiptFixInfo;
    } catch {
      return undefined;
    }
    const v = verifiedPr(receipt);
    if (!v) return undefined;
    try {
      const open = await findOpenPr(this.deps.paths.repoRoot, v.branch);
      return open && open.number === v.number ? { pr: v.number, url: v.url } : undefined;
    } catch {
      return { pr: v.number, url: v.url };
    }
  }

  private async nextTest() {
    const testId = this.s.queue.shift();
    if (!testId) {
      this.s.cycle++;
      this.s.scout = { runId: `${this.s.shiftId}-c${this.s.cycle}-scout`, planned: this.deps.config.scoutReruns, completed: 0 };
      this.s.phase = "scout";
      return;
    }
    const { lines } = await readLog(this.deps.paths.logPath);
    const ev = buildTestEvidence(lines, this.s.scout.runId, testId);
    const parts = testId.split(" > ");
    this.s.work = {
      testId,
      slug: slugForTest(testId),
      file: ev.file,
      name: parts.at(-1) ?? testId,
      startedAt: nowIso(),
      before: { failures: ev.failures, runs: ev.runs, rate: ev.failureRate, scoutRunId: this.s.scout.runId },
      requiredReruns: requiredReruns(ev.failureRate),
      attempt: 1,
      llmTries: 0,
      transientFailures: 0,
      llmCostUsd: 0,
      llmCalls: 0,
      feedback: null,
      attempts: [],
    };
    this.s.phase = "diagnose";
    await this.event("test_started", { before: this.s.work.before, requiredReruns: this.s.work.requiredReruns });
    this.log(`working on ${testId}: before ${ev.failures}/${ev.runs}, verification needs ${this.s.work.requiredReruns} clean reruns`);
  }

  // ---------------------------------------------------------------------------------------------- LLM steps

  private async llmFailed(r: { kind: string; message: string }, what: string) {
    const w = this.s.work!;
    await this.event("llm_error", { what, kind: r.kind, message: cap(r.message, 1500) });
    this.log(`  ${what} failed (${r.kind}): ${r.message.slice(0, 200)}`);
    if (r.kind === "budget") {
      this.s.budgetExhausted = true;
      return this.finalize("NEEDS_HUMAN", `LLM budget (budgetUsd ${this.deps.config.budgetUsd}) used up during ${what}`);
    }
    if (r.kind === "not_configured") return this.finalize("NEEDS_HUMAN", `LLM not configured: ${r.message}`);
    if (r.kind === "transient") {
      w.transientFailures++;
      if (w.transientFailures > 6) return this.finalize("NEEDS_HUMAN", `LLM kept failing during ${what}: ${r.message.slice(0, 300)}`);
      w.retryAt = new Date(Date.now() + backoffMs(w.transientFailures, 30_000, 1_800_000)).toISOString();
      return;
    }
    w.llmTries++;
    if (w.llmTries >= 2) return this.finalize("NEEDS_HUMAN", `${what} gave no valid output twice: ${r.message.slice(0, 300)}`);
  }

  private async diagnoseStep() {
    const w = this.s.work!;
    const { paths } = this.deps;
    const { lines } = await readLog(paths.logPath);
    const ev = buildTestEvidence(lines, w.before.scoutRunId, w.testId);
    const sources = await readTestSources(paths.targetDir, w.file);
    const summaryLine = `${w.before.failures}/${w.before.runs} reruns failed (rate ${(w.before.rate * 100).toFixed(1)}%), files loaded in a seeded random order each rerun, all files in one process`;
    this.log(`  diagnosing ${w.testId} with ${this.llm.model}...`);
    const r = await diagnose(this.llm, ev, sources, summaryLine);
    w.llmCostUsd += r.costUsd;
    w.llmCalls++;
    this.checkpointNow = true;
    if (!r.ok) return this.llmFailed(r, "diagnosis");
    w.diagnosis = r.value;
    w.llmTries = 0;
    w.transientFailures = 0;
    await this.event("diagnosis", { diagnosis: r.value, costUsd: r.costUsd });
    this.log(`  diagnosis: ${r.value.category} (confidence ${r.value.confidence}) - ${r.value.summary.slice(0, 160)}`);
    this.s.phase = "fix";
  }

  private async fixStep() {
    const w = this.s.work!;
    const { paths, config } = this.deps;
    const worktree = path.join(paths.worktreesDir, this.s.shiftId, w.slug);
    const branch = `flakehunter/${w.slug}`;
    const wt = await freshWorktree(paths.repoRoot, worktree, branch, `origin/${config.baseBranch}`);
    const repoDir = path.join(wt.dir, paths.targetRel);
    const sources = await readTestSources(repoDir, w.file);
    this.log(`  fixer attempt ${w.attempt}/${config.maxAttempts}...`);
    const r = await proposeFix(this.llm, { testId: w.testId, diagnosis: w.diagnosis!, sources, feedback: w.feedback, attempt: w.attempt });
    w.llmCostUsd += r.costUsd;
    w.llmCalls++;
    this.checkpointNow = true;
    if (!r.ok) return this.llmFailed(r, `fix attempt ${w.attempt}`);
    w.llmTries = 0;
    w.transientFailures = 0;
    const p: FixProposal = r.value;
    const proposal = { decision: p.decision, confidence: p.confidence, summary: p.summary, reason: p.reason };
    await this.event("fix_proposal", { attempt: w.attempt, proposal, files: p.changes.map((c) => c.path), costUsd: r.costUsd });

    if (p.decision === "quarantine" || p.confidence < config.minFixConfidence) {
      w.attempts.push({ attempt: w.attempt, startedAt: nowIso(), finishedAt: nowIso(), proposal, outcome: "QUARANTINED", feedback: null });
      await removeWorktree(paths.repoRoot, worktree);
      return this.finalize("QUARANTINED", p.decision === "quarantine" ? `Fixer quarantined the test: ${p.reason}` : `Fixer confidence ${p.confidence} is below ${config.minFixConfidence}: ${p.reason}`);
    }

    const current = new Map<string, string | undefined>();
    for (const c of p.changes) {
      const rel = normalizeRelPath(c.path);
      if (!rel) continue;
      current.set(rel, await readFile(path.join(repoDir, rel), "utf8").catch(() => undefined));
    }
    const problems = guardPatch({ proposal: p, currentFiles: current, targetFile: w.file, targetTestName: w.name });
    if (problems.length) {
      const feedback = `Your patch was rejected before testing:\n- ${problems.join("\n- ")}`;
      w.attempts.push({ attempt: w.attempt, startedAt: nowIso(), finishedAt: nowIso(), proposal, outcome: "REJECTED_BY_GUARD", feedback });
      await this.event("patch_rejected", { attempt: w.attempt, problems });
      this.log(`  patch rejected: ${problems.join("; ")}`);
      await removeWorktree(paths.repoRoot, worktree);
      return this.nextAttemptOrGiveUp(feedback);
    }
    for (const c of p.changes) await writeFile(path.join(repoDir, normalizeRelPath(c.path)!), c.content, "utf8");
    const { sha, diff } = await commitAll(wt.dir, `flakehunter: fix flaky test ${w.testId}\n\nAttempt ${w.attempt}. ${p.summary}\n\nRoot cause (${w.diagnosis!.category}): ${w.diagnosis!.summary}`);
    w.current = { startedAt: nowIso(), proposal, worktree, commit: sha, diff: cap(diff, 8000), verify: { planned: w.requiredReruns, runs: 0, failures: 0, missing: 0 } };
    await this.event("patch_committed", { attempt: w.attempt, branch, commit: sha, diff: cap(diff, 8000) });
    this.log(`  patch committed on ${branch} (${sha.slice(0, 8)}): ${p.summary}`);
    this.s.phase = "verify";
  }

  private async nextAttemptOrGiveUp(feedback: string) {
    const w = this.s.work!;
    if (w.attempt >= this.deps.config.maxAttempts) return this.finalize("NEEDS_HUMAN", `no verified fix after ${w.attempt} attempts`);
    w.attempt++;
    w.feedback = feedback;
    delete w.current;
    this.s.phase = "fix";
  }

  // ---------------------------------------------------------------------------------------------- Gatekeeper

  private async verifyStep() {
    const w = this.s.work!;
    const c = w.current!;
    const repoDir = path.join(c.worktree, this.deps.paths.targetRel);
    const runId = `${this.s.shiftId}-${w.slug}-a${w.attempt}-verify`;
    const rerun = c.verify.runs + 1;
    const files = await discoverTestFiles(repoDir, this.deps.paths.testDir);
    const seed = rerunSeed(runId, rerun);
    const order = seededShuffle(files, seed);
    const startedAt = nowIso();
    const r = await runTestsOnce({ targetDir: repoDir, files: order, timeoutMs: 60_000 });
    await appendRerun(this.deps.paths.logPath, { runId, rerun, attempt: `${runId}-${rerun}-${Date.now()}`, seed, order, exitCode: r.exitCode, timedOut: r.timedOut, startedAt, finishedAt: nowIso(), malformedLines: r.malformedLines, results: r.results });
    const t = r.results.find((x) => x.testId === w.testId);
    const v = c.verify as { -readonly [K in keyof VerifyEvidence]: VerifyEvidence[K] };
    v.runs = rerun;
    if (!t || t.status === "skip") v.missing++;
    else if (t.status === "fail") v.failures++;
    if ((!t || t.status !== "pass") && !v.firstFailure) v.firstFailure = { rerun, error: t ? t.error : null, order };
    if (rerun % 10 === 0 || v.failures || v.missing || rerun === v.planned) this.log(`  verify ${rerun}/${v.planned}: target failures ${v.failures}, missing ${v.missing}`);
    if (v.failures || v.missing) return this.gate();
    if (v.runs >= v.planned) this.s.phase = "suite";
  }

  private async suiteStep() {
    const w = this.s.work!;
    const c = w.current!;
    const repoDir = path.join(c.worktree, this.deps.paths.targetRel);
    const files = await discoverTestFiles(repoDir, this.deps.paths.testDir);
    const runId = `${this.s.shiftId}-${w.slug}-a${w.attempt}-suite`;
    const startedAt = nowIso();
    const r = await runTestsOnce({ targetDir: repoDir, files, timeoutMs: 120_000 });
    await appendRerun(this.deps.paths.logPath, { runId, rerun: 1, attempt: `${runId}-${Date.now()}`, seed: 0, order: files, exitCode: r.exitCode, timedOut: r.timedOut, startedAt, finishedAt: nowIso(), malformedLines: r.malformedLines, results: r.results });
    c.suite = findRegressions(new Map(Object.entries(this.s.baseline)), r.results, w.testId, r.exitCode);
    await this.event("suite", c.suite);
    this.log(`  full suite: ${r.results.length} tests, regressions ${c.suite.regressions.length}, missing ${c.suite.missingTests.length}, known-flaky failures ${c.suite.knownFlakyFailures.length}`);
    if (!suitePassed(c.suite)) return this.gate();
    this.s.phase = "sonar";
  }

  private async sonarStep() {
    const w = this.s.work!;
    const c = w.current!;
    const { config, paths } = this.deps;
    const cfg = sonarConfigFromEnv();
    if ("missing" in cfg) {
      c.sonar = { status: "SONAR_UNAVAILABLE", reason: `not configured: ${cfg.missing.join(", ")} missing in agents/.env` };
      return this.gate();
    }
    const client = new SonarClient(cfg);
    const branch = `flakehunter/${w.slug}`;

    if (!c.sonarProgress) {
      const push = await forcePush(c.worktree, branch);
      if (push.code !== 0) {
        c.sonar = { status: "SONAR_UNAVAILABLE", reason: `git push of ${branch} failed, so Sonar cannot analyse it: ${push.stderr.trim().slice(0, 300)}` };
        return this.gate();
      }
      const now = Date.now();
      const mode = config.sonarMode === "pr" || w.pr ? "pr" : "branch";
      c.sonarProgress = { mode, pushedAt: new Date(now).toISOString(), headSha: c.commit, branchWaitUntil: new Date(now + config.sonarBranchWaitMinutes * 60_000).toISOString(), giveUpAt: new Date(now + config.sonarTimeoutMinutes * 60_000).toISOString(), errors: 0 };
      await this.event("pushed", { branch, commit: c.commit, sonarMode: mode });
      this.log(`  pushed ${branch}; waiting for SonarQube Cloud (${mode === "branch" ? "branch analysis first" : "pull request analysis"})`);
      if (mode === "pr") await this.openDraftPr(branch);
      this.checkpointNow = true;
      return;
    }

    const sp = c.sonarProgress;
    try {
      const target: Target = sp.mode === "branch" ? { branch } : { pullRequest: w.pr!.number };
      const analysis = await client.analysis(target);
      if (analysisMatches(analysis, sp.headSha, sp.pushedAt)) {
        c.sonar = await client.gate(target);
        await this.event("sonar_gate", c.sonar);
        this.log(`  SonarQube Cloud quality gate (${sp.mode}): ${c.sonar.status} ${c.sonar.link ?? ""}`);
        return this.gate();
      }
      if (sp.mode === "branch" && Date.now() > Date.parse(sp.branchWaitUntil)) {
        if (config.sonarMode === "branch") {
          c.sonar = { status: "SONAR_UNAVAILABLE", via: "branch", reason: `no Sonar analysis of ${branch}@${sp.headSha.slice(0, 8)} within ${config.sonarBranchWaitMinutes} min (branch analysis may not be available on this plan)` };
          return this.gate();
        }
        await this.event("sonar_branch_unavailable", { branch, waitedMinutes: config.sonarBranchWaitMinutes });
        this.log(`  no branch analysis after ${config.sonarBranchWaitMinutes} min; opening a draft PR for Sonar's PR analysis`);
        sp.mode = "pr";
        await this.openDraftPr(branch);
        this.checkpointNow = true;
        return;
      }
      if (Date.now() > Date.parse(sp.giveUpAt)) {
        c.sonar = { status: "SONAR_UNAVAILABLE", via: sp.mode === "branch" ? "branch" : "pull_request", link: client.link(target), reason: `no Sonar analysis of ${sp.headSha.slice(0, 8)} within ${config.sonarTimeoutMinutes} min` };
        return this.gate();
      }
    } catch (error) {
      if (!(error instanceof SonarUnavailable)) throw error;
      sp.errors++;
      await this.event("sonar_error", { message: error.message, errors: sp.errors });
      if (sp.errors >= 3) {
        c.sonar = { status: "SONAR_UNAVAILABLE", reason: error.message };
        return this.gate();
      }
    }
    await sleep(Math.min(20_000, this.tickEnd - Date.now()));
  }

  private async openDraftPr(branch: string) {
    const w = this.s.work!;
    const c = w.current!;
    if (w.pr) return;
    try {
      const pr = await createDraftPr(this.deps.paths.repoRoot, {
        branch,
        base: this.deps.config.baseBranch,
        title: `FlakeHunter: fix flaky test ${w.name}`,
        body: `Automated fix proposed by FlakeHunter's night shift (draft until the Gatekeeper finishes).\n\n**Test:** \`${w.testId}\`\n**Root cause (${w.diagnosis!.category}):** ${w.diagnosis!.summary}\n**Before:** ${w.before.failures}/${w.before.runs} Scout reruns failed\n**Verification so far:** ${c.verify.failures}/${c.verify.runs} reruns failed (needed ${w.requiredReruns}); full suite: no regressions\n\nThis PR is marked ready only if the SonarQube Cloud quality gate passes.`,
      });
      w.pr = { number: pr.number, url: pr.url };
      await this.event("pr_opened", { number: pr.number, url: pr.url, draft: true });
      this.log(`  draft PR #${pr.number}: ${pr.url}`);
    } catch (error) {
      c.sonar = { status: "SONAR_UNAVAILABLE", via: "pull_request", reason: `could not open the draft PR needed for Sonar's PR analysis: ${error instanceof Error ? error.message : String(error)}`.slice(0, 500) };
      await this.gate();
    }
  }

  private async gate() {
    const w = this.s.work!;
    const c = w.current!;
    const d = decide({ verify: c.verify, suite: c.suite, sonar: c.sonar, attempt: w.attempt, maxAttempts: this.deps.config.maxAttempts });
    w.attempts.push({ attempt: w.attempt, startedAt: c.startedAt, finishedAt: nowIso(), proposal: c.proposal, commit: c.commit, diff: c.diff, verify: c.verify, suite: c.suite, sonar: c.sonar, outcome: d.outcome, feedback: d.feedback });
    await this.event("gate_decision", { attempt: w.attempt, outcome: d.outcome, failedChecks: d.failedChecks, feedback: d.feedback });
    this.log(`  Gatekeeper: ${d.outcome}${d.failedChecks.length ? ` (failed: ${d.failedChecks.join(", ")})` : ""}`);
    this.checkpointNow = true;
    const repoRoot = this.deps.paths.repoRoot;

    if (d.outcome === "RETRY") {
      await removeWorktree(repoRoot, c.worktree);
      return this.nextAttemptOrGiveUp(`${d.feedback}\n\nThe previous attempt's patch was:\n${cap(c.diff, 3000)}`);
    }
    if (d.outcome === "VERIFIED") {
      if (w.pr) {
        const r = await markReady(repoRoot, w.pr.number);
        await this.event("pr_ready", { number: w.pr.number, ok: r.code === 0, stderr: r.stderr.slice(0, 300) });
      } else {
        // Verified through branch analysis: open the PR for a human to merge.
        try {
          const pr = await createDraftPr(repoRoot, { branch: `flakehunter/${w.slug}`, base: this.deps.config.baseBranch, title: `FlakeHunter: fix flaky test ${w.name}`, body: `VERIFIED by FlakeHunter. See the proof receipt runs/receipts/${w.slug}.json.` });
          await markReady(repoRoot, pr.number);
          w.pr = { number: pr.number, url: pr.url };
        } catch (error) {
          await this.event("pr_error", { message: String(error) });
        }
      }
    } else if (w.pr && d.outcome === "NEEDS_HUMAN") {
      await closePr(repoRoot, w.pr.number, `FlakeHunter Gatekeeper: NEEDS_HUMAN after ${w.attempt} attempt(s).\n\n${cap(d.feedback ?? "", 3000)}`);
    } else if (w.pr && d.outcome === "SONAR_UNAVAILABLE") {
      await commentPr(repoRoot, w.pr.number, `FlakeHunter Gatekeeper: SONAR_UNAVAILABLE. ${d.feedback ?? ""}\nReruns and the full suite passed, but the quality gate could not be read, so this is NOT verified. Left as draft.`);
    }
    await removeWorktree(repoRoot, c.worktree);
    const reason = d.outcome === "VERIFIED" ? "reruns, full suite and SonarQube Cloud quality gate all passed" : d.feedback ?? d.outcome;
    return this.finalize(d.outcome === "SONAR_UNAVAILABLE" ? "SONAR_UNAVAILABLE" : d.outcome === "VERIFIED" ? "VERIFIED" : "NEEDS_HUMAN", reason);
  }

  // ---------------------------------------------------------------------------------------------- end of a test

  private async finalize(status: FinalStatus, reason: string) {
    const w = this.s.work!;
    if (w.current && !w.attempts.some((a) => a.commit === w.current!.commit)) {
      w.attempts.push({ attempt: w.attempt, startedAt: w.current.startedAt, finishedAt: nowIso(), proposal: w.current.proposal, commit: w.current.commit, diff: w.current.diff, verify: w.current.verify, suite: w.current.suite, sonar: w.current.sonar, outcome: status, feedback: null });
      await removeWorktree(this.deps.paths.repoRoot, w.current.worktree).catch(() => undefined);
    }
    // The fix step creates this worktree before its LLM call, so a test can end (LLM failure, budget) with it still there.
    await removeWorktree(this.deps.paths.repoRoot, path.join(this.deps.paths.worktreesDir, this.s.shiftId, w.slug)).catch(() => undefined);
    const receipt = await writeReceipt(this.deps.paths.receiptsDir, {
      shiftId: this.s.shiftId,
      testId: w.testId,
      slug: w.slug,
      status,
      reason,
      diagnosis: w.diagnosis,
      before: w.before,
      requiredReruns: w.requiredReruns,
      attempts: w.attempts,
      branch: w.attempts.some((a) => a.commit) ? `flakehunter/${w.slug}` : undefined,
      pr: w.pr,
      llm: { model: this.deps.config.model, calls: w.llmCalls, costUsd: w.llmCostUsd, usdInrRate: this.deps.config.usdInrRate },
      startedAt: w.startedAt,
      finishedAt: nowIso(),
      logPath: this.deps.paths.logPath,
    });
    this.s.handled[w.testId] = { status, receipt, at: nowIso() };
    await this.event("test_finished", { status, reason: cap(reason, 1500), receipt, llmCostUsd: w.llmCostUsd });
    this.log(`  ${status}: ${w.testId}  receipt ${receipt}`);
    delete this.s.work;
    this.checkpointNow = true;
    await this.nextTest();
  }

  private async timeUp() {
    if (this.s.work) await this.finalize("TIME_UP", "the night shift reached its deadline before this test was finished");
    this.s.queue = [];
    this.s.phase = "done";
    this.s.doneReason = "deadline reached";
    await this.event("shift_done", { reason: this.s.doneReason, handled: this.s.handled, spend: this.llm.spend() });
  }
}

function passMinMs(state: ShiftState): number {
  return state.minPassMs ?? minPassMs((Date.parse(state.deadline) - Date.parse(state.startedAt)) / 3_600_000);
}

/** Idles (logging "idle until <time>" once) until the state's nextPassAt, never past the deadline. */
export async function idleUntilNextPass(state: ShiftState, deps: ShiftDeps): Promise<void> {
  if (state.phase === "done") return;
  const wait = idleWaitMs(Date.now(), state.nextPassAt ? Date.parse(state.nextPassAt) : undefined, Date.parse(state.deadline));
  if (wait <= 0) return;
  const until = new Date(Date.now() + wait).toISOString();
  deps.log(`idle until ${until.slice(11, 19)} (pass ${state.ticks + 1}, paced to ${Math.round(passMinMs(state) / 1000)} s per pass)`);
  await appendEvent(deps.paths.logPath, { shiftId: state.shiftId, cycle: state.cycle, phase: state.phase, kind: "idle", data: { until, waitMs: wait } });
  await sleep(wait);
}

export async function runTick(state: ShiftState, deps: ShiftDeps): Promise<ShiftState> {
  return new Ticker(state, deps).run();
}

// ------------------------------------------------------------------------------------------------ the workflow

export function createNightShiftWorkflow(initial: ShiftState, deps: ShiftDeps) {
  const tickTool = tool({
    name: "night_shift_tick",
    description: "Advances the FlakeHunter night shift by one bounded tick of work and returns the next shift state.",
    inputSchema: { type: "object", properties: { shift: { type: "object" } }, required: ["shift"], additionalProperties: true },
    returnsCommand: true,
    mutating: true,
    annotations: { idempotent: true },
    execute: async (args: JsonObject) => {
      await idleUntilNextPass(args.shift as unknown as ShiftState, deps);
      const passStart = Date.now();
      // JSON round trip: Omega state channels hold JSON only, and a field set to undefined is not JSON
      // (Omega refuses it with "Workflow reducer type mismatch").
      const next = JSON.parse(JSON.stringify(await runTick(args.shift as unknown as ShiftState, deps))) as ShiftState;
      next.nextPassAt = new Date(nextPassAt(passStart, passMinMs(next), Date.parse(next.deadline))).toISOString();
      const outOfTicks = next.ticks >= MAX_TICKS - 1;
      if (outOfTicks && next.phase !== "done") {
        next.phase = "done";
        next.doneReason = `tick limit (${MAX_TICKS}) reached before the deadline`;
      }
      return {
        done: next.phase === "done",
        tick: next.ticks,
        phase: next.phase,
        cycle: next.cycle,
        spentUsd: next.spend.usd,
        omegaCommand: { update: { shift: next as unknown as Record<string, never> } },
      };
    },
  });
  const workflow = defineWorkflow({
    id: NIGHT_SHIFT_WORKFLOW_ID,
    name: "FlakeHunter Night Shift",
    version: "1",
    description: "Scout -> Diagnose -> Fix -> Gatekeeper, in cycles until the deadline.",
    state: { channels: { shift: { reducer: "last", default: initial as unknown as Record<string, never> } } },
    steps: [inputStep("in"), toolStep("tick", tickTool, { inputFrom: "state" }), outputStep("out")],
    edges: [
      workflowEdge("in", "tick"),
      workflowLoopEdge("tick", "tick", { until: { path: "output.content.done", equals: true }, maxPasses: MAX_TICKS }),
      workflowEdge("tick", "out"),
    ],
  });
  return { workflow, tickTool };
}

export function defaultWorktreesDir(): string {
  return process.env.FLAKEHUNTER_WORKTREES_DIR ? path.resolve(process.env.FLAKEHUNTER_WORKTREES_DIR) : path.join(os.homedir(), ".flakehunter", "worktrees");
}

export async function ensureDirs(paths: ShiftPaths): Promise<void> {
  await mkdir(paths.runsDir, { recursive: true });
  await mkdir(paths.receiptsDir, { recursive: true });
  await mkdir(paths.worktreesDir, { recursive: true });
}

export { findOpenPr };
