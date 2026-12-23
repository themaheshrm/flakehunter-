// `npm start -- --hours 7`: start or resume the night shift (one durable Omega workflow).
import { existsSync } from "node:fs";
import { readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { randomBytes } from "node:crypto";
import { createOmega } from "@future-agi/omega-sdk";
import { createWorkflowCheckpointer, FileWorkflowRunStore } from "@future-agi/omega-core";
import { ghPath, run } from "./git.ts";
import { Llm } from "./llm.ts";
import { createNightShiftWorkflow, defaultWorktreesDir, ensureDirs, initialShiftState, MAX_TICKS, type NightShiftConfig, type ShiftPaths, type ShiftState } from "./night-shift.ts";
import { writeShiftSummary } from "./shift-summary.ts";
import { sonarConfigFromEnv } from "./sonar.ts";

const AGENTS_DIR = path.resolve(fileURLToPath(new URL("..", import.meta.url)));
const RUNS_DIR = path.join(AGENTS_DIR, "runs");
const POINTER = path.join(RUNS_DIR, "active-shift.json");

interface ShiftPointer {
  readonly shiftId: string;
  readonly startedAt: string;
  readonly hours: number;
  readonly config: NightShiftConfig;
}

const log = (m: string) => console.log(`[night] ${new Date().toISOString().slice(11, 19)} ${m}`);

function loadEnv(): void {
  const file = path.join(AGENTS_DIR, ".env");
  if (existsSync(file)) process.loadEnvFile(file);
}

async function loadNightConfig(overrides: { budgetUsd?: string; only?: string }): Promise<{ config: NightShiftConfig; targetDir: string; testDir: string }> {
  const raw = JSON.parse(await readFile(path.join(AGENTS_DIR, "scout.config.json"), "utf8")) as { targetDir?: string; testDir?: string; nightShift?: Partial<NightShiftConfig> };
  const n = raw.nightShift ?? {};
  const budgetUsd = overrides.budgetUsd !== undefined ? Number(overrides.budgetUsd) : n.budgetUsd ?? 2;
  if (!(budgetUsd > 0)) throw new Error(`budgetUsd must be a positive number, got ${overrides.budgetUsd ?? n.budgetUsd}`);
  const config: NightShiftConfig = {
    scoutReruns: n.scoutReruns ?? 50,
    maxAttempts: n.maxAttempts ?? 3,
    budgetUsd,
    model: process.env.FLAKEHUNTER_MODEL ?? n.model ?? "gemini:gemini-3.5-flash-lite",
    usdInrRate: n.usdInrRate ?? 85,
    sonarMode: n.sonarMode ?? "auto",
    sonarBranchWaitMinutes: n.sonarBranchWaitMinutes ?? 3,
    sonarTimeoutMinutes: n.sonarTimeoutMinutes ?? 15,
    minFixConfidence: n.minFixConfidence ?? 0.6,
    baseBranch: n.baseBranch ?? "main",
    llmMaxRetries: n.llmMaxRetries ?? 5,
    ...(overrides.only ? { only: overrides.only } : {}),
  };
  return { config, targetDir: path.resolve(AGENTS_DIR, raw.targetDir ?? "../target-repo"), testDir: raw.testDir ?? "test" };
}

async function preflight(config: NightShiftConfig, repoRoot: string): Promise<void> {
  const llm = Llm.readiness(config.model);
  if (llm) throw new Error(`LLM not ready: ${llm}`);
  const sonar = sonarConfigFromEnv();
  if ("missing" in sonar) log(`WARNING: SonarQube Cloud not configured (${sonar.missing.join(", ")}); every fix will end SONAR_UNAVAILABLE, never VERIFIED`);
  const gh = await run(ghPath(), ["auth", "status"], repoRoot, 30_000);
  if (gh.code !== 0) log(`WARNING: GitHub CLI not logged in (${ghPath()}); draft PRs for Sonar's PR analysis cannot be opened`);
  const status = await run("git", ["status", "--porcelain"], repoRoot);
  if (status.code !== 0) throw new Error(`not a git repository: ${repoRoot}`);
}

export async function runNightShift(opts: { hours: string; budgetUsd?: string; only?: string; fresh: boolean }): Promise<void> {
  loadEnv();
  const hours = Number(opts.hours);
  if (!(hours > 0 && hours <= 24)) throw new Error(`--hours must be a number from 0 (exclusive) to 24, got ${opts.hours}`);
  const repoRoot = path.resolve(AGENTS_DIR, "..");

  let pointer: ShiftPointer | undefined = opts.fresh || !existsSync(POINTER) ? undefined : (JSON.parse(await readFile(POINTER, "utf8")) as ShiftPointer);
  const { config, targetDir, testDir } = await loadNightConfig({ budgetUsd: opts.budgetUsd, only: opts.only });
  if (!pointer) {
    const stamp = new Date().toISOString().replace(/[-:]/g, "").replace(/\..+/, "").replace("T", "-");
    pointer = { shiftId: `shift-${stamp}-${randomBytes(2).toString("hex")}`, startedAt: new Date().toISOString(), hours, config };
  } else if (hours !== pointer.hours) {
    log(`note: --hours ${hours} ignored; shift ${pointer.shiftId} was started with --hours ${pointer.hours} (use --new to start over)`);
  }
  const paths: ShiftPaths = {
    repoRoot,
    targetDir,
    targetRel: path.relative(repoRoot, targetDir).split(path.sep).join("/"),
    testDir,
    runsDir: RUNS_DIR,
    receiptsDir: path.join(RUNS_DIR, "receipts"),
    logPath: path.join(RUNS_DIR, `${pointer.shiftId}.jsonl`),
    worktreesDir: defaultWorktreesDir(),
  };
  await ensureDirs(paths);
  await preflight(pointer.config, repoRoot);
  await writeFile(POINTER, JSON.stringify(pointer, null, 2) + "\n", "utf8");

  const deps = { config: pointer.config, paths, log };
  const initial = initialShiftState({ shiftId: pointer.shiftId, startedAt: pointer.startedAt, hours: pointer.hours, scoutReruns: pointer.config.scoutReruns });
  const { workflow, tickTool } = createNightShiftWorkflow(initial, deps);
  const storeDir = process.env.OMEGA_STORE_DIR ? path.resolve(process.env.OMEGA_STORE_DIR) : path.join(os.homedir(), ".flakehunter", "omega-store");
  const checkpointer = createWorkflowCheckpointer({ store: new FileWorkflowRunStore(path.join(storeDir, "night-shift-runs.json")), durability: "sync", maxCheckpoints: 5 });
  const app = createOmega({ tools: [tickTool] });

  const snapshot = await app.getWorkflowState(pointer.shiftId, { checkpointer });
  const saved = snapshot?.values?.shift as ShiftState | undefined;
  if (!snapshot) {
    log(`STARTED shift ${pointer.shiftId}: ${pointer.hours} h until ${initial.deadline}, budget $${pointer.config.budgetUsd}, model ${pointer.config.model}, ${initial.tickMs / 1000}s ticks`);
  } else if (saved?.phase === "done") {
    log(`shift ${pointer.shiftId} already finished (${saved.doneReason})`);
  } else {
    log(`RESUMED from checkpoint ${snapshot.checkpointId} (shift ${pointer.shiftId}, cycle ${saved?.cycle}, phase ${saved?.phase}${saved?.work ? `, test ${saved.work.testId} attempt ${saved.work.attempt}` : ""}, tick ${saved?.ticks}, spent $${saved?.spend.usd.toFixed(4)})`);
  }
  log(`log: ${paths.logPath}`);

  let final = saved;
  if (saved?.phase !== "done") {
    const out = await app.runWorkflow(workflow, { shiftId: pointer.shiftId }, {
      threadId: pointer.shiftId,
      checkpointer,
      maxSupersteps: MAX_TICKS + 5,
    });
    final = (out.state?.shift as ShiftState | undefined) ?? final;
    if (out.status !== "succeeded") {
      log(`workflow ended ${out.status}${out.stopReason ? `: ${out.stopReason.message}` : ""}. Run the same command again to resume.`);
      process.exitCode = 1;
      return;
    }
  }
  if (!final) return;
  const summaryPath = path.join(RUNS_DIR, `${pointer.shiftId}-shift-summary.json`);
  await writeShiftSummary({ shiftId: final.shiftId, startedAt: final.startedAt, deadline: final.deadline, finishedAt: new Date().toISOString(), ...(final.doneReason ? { doneReason: final.doneReason } : {}), cycles: final.cycle, ticks: final.ticks, spend: final.spend, handled: final.handled }, pointer.config.usdInrRate);
  log(`shift done (${final.doneReason}): ${final.cycle} cycle(s), $${final.spend.usd.toFixed(4)} spent`);
  for (const [testId, h] of Object.entries(final.handled)) log(`  ${h.status.padEnd(17)} ${testId}`);
  log(`wrote ${summaryPath}`);
  await rm(POINTER, { force: true });
}
