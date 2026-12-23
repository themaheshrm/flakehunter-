// Shift summary (flakehunter.shift-summary/v2): what a night shift did, in one readable JSON file.
//
// Written by `npm start -- --hours N` when a shift ends. For a shift that already ended, rebuild it from its log:
//   node src/shift-summary.ts --shift <shift-id>
// The v1 fields (shiftId, startedAt, deadline, finishedAt, doneReason, cycles, ticks, spend, handled) keep their
// names and values, except that receipt paths in `handled` become repo-relative (no local user folder in a shared
// file). Everything added is computed from runs/<shift-id>.jsonl(.gz) and runs/receipts/.
import fs from "node:fs";
import path from "node:path";
import { readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { slugForTest } from "./git.ts";
import { readLogStats, readReceipts, type Receipt } from "./morning-report.ts";
import { MAX_TICKS } from "./night-shift.ts";
import { PACED_PASSES } from "./pacing.ts";

const AGENTS_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const REPO_ROOT = path.dirname(AGENTS_DIR);
const RUNS_DIR = path.join(AGENTS_DIR, "runs");
const SONAR_PROJECT_URL = "https://sonarcloud.io/project/overview?id=themaheshrm_flakehunter";

/** The v1 summary: the shift state as the night shift left it. */
export interface ShiftCore {
  shiftId: string;
  startedAt: string;
  deadline: string;
  finishedAt: string;
  doneReason?: string;
  cycles: number;
  ticks: number;
  spend: { usd: number; inputTokens: number; outputTokens: number; totalTokens: number; calls: number };
  handled: Record<string, { status: string; receipt: string; at: string }>;
}

const pad = (n: number) => String(n).padStart(2, "0");
function istIso(iso: string): string {
  const d = new Date(Date.parse(iso) + 330 * 60_000);
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}T${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}+05:30`;
}
function human(seconds: number): string {
  return `${Math.floor(seconds / 3600)} h ${pad(Math.floor((seconds % 3600) / 60))} min ${pad(seconds % 60)} s`;
}
const round = (x: number, d = 4) => Math.round(x * 10 ** d) / 10 ** d;
const rel = (p: string) => path.relative(REPO_ROOT, p).split(path.sep).join("/");

export async function buildShiftSummary(core: ShiftCore, usdInrRate?: number): Promise<Record<string, unknown>> {
  const { stats, file } = await readLogStats(core.shiftId);
  const receipts = await readReceipts();
  const byTest = new Map<string, Receipt>(receipts.map((r) => [r.testId, r]));
  const pending = new Map((stats.lastTriage?.pending ?? []).map((p) => [p.testId, p]));
  const seconds = Math.round((Date.parse(core.finishedAt) - Date.parse(core.startedAt)) / 1000);
  const hoursRequested = round((Date.parse(core.deadline) - Date.parse(core.startedAt)) / 3_600_000, 2);
  const tests = [...stats.perTest].sort(([a], [b]) => a.localeCompare(b));
  const flaky = tests.filter(([, v]) => v.failures > 0 && v.failures < v.runs);
  const stable = tests.filter(([, v]) => v.failures === 0);
  const failing = tests.filter(([, v]) => v.runs > 0 && v.failures === v.runs);
  const handledCounts: Record<string, number> = {};
  for (const h of Object.values(core.handled)) handledCounts[h.status] = (handledCounts[h.status] ?? 0) + 1;
  const rate = usdInrRate ?? receipts.find((r) => r.llm?.usdInrRate)?.llm?.usdInrRate;
  const gz = path.join(RUNS_DIR, `${core.shiftId}.jsonl.gz`);
  const report = path.join(REPO_ROOT, "reports", `morning-${core.startedAt.slice(0, 10)}.html`);
  const resumes = stats.eventKinds.resumed;

  return {
    schema: "flakehunter.shift-summary/v2",
    // ---- v1 fields, unchanged
    shiftId: core.shiftId,
    startedAt: core.startedAt,
    deadline: core.deadline,
    finishedAt: core.finishedAt,
    doneReason: core.doneReason ?? null,
    cycles: core.cycles,
    ticks: core.ticks,
    spend: core.spend,
    handled: Object.fromEntries(Object.entries(core.handled).map(([k, h]) => [k, { ...h, receipt: path.isAbsolute(h.receipt) ? rel(h.receipt) : h.receipt }])),
    // ---- added in v2, computed from the log and the receipts
    headline: `${human(seconds)} unattended, ${stats.testExecutions.toLocaleString("en-US")} test runs, ${flaky.length} flaky tests: ${Object.entries(handledCounts).map(([k, v]) => `${v} ${k}`).join(", ") || "none worked on"}${pending.size ? `, ${pending.size} with a fix pending in a PR` : ""}. Ended: ${core.doneReason ?? "unknown"}.`,
    time: {
      hoursRequested,
      durationSeconds: seconds,
      duration: human(seconds),
      startedAtIst: istIso(core.startedAt),
      finishedAtIst: istIso(core.finishedAt),
      ranToDeadline: core.doneReason === "deadline reached",
    },
    passes: {
      used: core.ticks,
      limit: MAX_TICKS,
      pacedFor: PACED_PASSES,
      minPassSeconds: round((hoursRequested * 3600) / PACED_PASSES, 1),
      idleWaits: stats.eventKinds.idle ?? 0,
    },
    work: {
      scoutCycles: core.cycles,
      suiteReruns: stats.committedReruns,
      testsInSuite: stats.perTest.size,
      testExecutions: stats.testExecutions,
      firstLogLine: stats.firstTs ?? null,
      lastLogLine: stats.lastTs ?? null,
    },
    tests: {
      flaky: flaky.map(([testId, v]) => {
        const r = byTest.get(testId);
        const p = pending.get(testId);
        const h = core.handled[testId];
        return {
          testId,
          failuresTonight: v.failures,
          runsTonight: v.runs,
          failureRateTonight: round(v.failures / v.runs),
          rootCause: r?.rootCause?.category ?? null,
          outcomeTonight: h ? h.status : p ? `fix pending in PR #${p.pr}` : "not worked on",
          pullRequest: p ? { number: p.pr, url: p.url } : (r?.fix?.pullRequest ?? null),
          receipt: r ? `agents/runs/receipts/${slugForTest(testId)}.json` : null,
          receiptStatus: r?.status ?? null,
          verifiedByShift: r?.status === "VERIFIED" ? r.shiftId : null,
          beforeAfter: r?.before?.display && r?.after?.display ? `${r.before.display} → ${r.after.display}` : null,
        };
      }),
      stableCount: stable.length,
      stable: stable.map(([id]) => id),
      alwaysFailing: failing.map(([id]) => id),
    },
    outcomesTonight: handledCounts,
    resumes: {
      count: resumes ?? (stats.duplicateReruns === 0 && stats.maxGapMs < 5 * 60_000 ? 0 : null),
      evidence:
        resumes !== undefined
          ? `${resumes} "resumed" events in the log`
          : `inferred: no rerun recorded twice, longest gap between log lines ${Math.round(stats.maxGapMs / 1000)} s (resumes are printed to the console, not written to the log)`,
      duplicateReruns: stats.duplicateReruns,
      longestLogGapSeconds: round(stats.maxGapMs / 1000, 1),
    },
    cost: {
      usd: round(core.spend.usd, 6),
      inr: rate ? round(core.spend.usd * rate, 2) : null,
      llmCalls: core.spend.calls,
      note: `Estimated: Omega list price × reported tokens${rate ? `; INR at a fixed rate of ${rate} from scout.config.json, not a live exchange rate` : ""}.`,
    },
    files: {
      log: rel(fs.existsSync(gz) ? gz : file),
      logNote: fs.existsSync(gz) ? "gzipped JSON Lines; every line has a timestamp" : "JSON Lines; every line has a timestamp",
      receipts: "agents/runs/receipts/",
      morningReport: fs.existsSync(report) ? rel(report) : null,
      sonarQubeProject: SONAR_PROJECT_URL,
    },
  };
}

export async function writeShiftSummary(core: ShiftCore, usdInrRate?: number): Promise<string> {
  const out = path.join(RUNS_DIR, `${core.shiftId}-shift-summary.json`);
  await writeFile(out, JSON.stringify(await buildShiftSummary(core, usdInrRate), null, 2) + "\n", "utf8");
  return out;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const i = process.argv.indexOf("--shift");
  const shiftId = i >= 0 ? process.argv[i + 1] : undefined;
  if (!shiftId) {
    console.error("usage: node src/shift-summary.ts --shift <shift-id>");
    process.exit(2);
  }
  const existing = JSON.parse(await readFile(path.join(RUNS_DIR, `${shiftId}-shift-summary.json`), "utf8")) as ShiftCore;
  console.log(`wrote ${await writeShiftSummary(existing)}`);
}
