// Proof Receipt: one JSON file per handled test in runs/receipts/<slug>.json. Every number in it is copied from
// evidence recorded during the shift (rerun log, Gatekeeper results, Sonar API answers, Omega's spend ledger).
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import type { Diagnosis } from "./evidence.ts";
import { achievedConfidence, passByLuckProbability, TARGET_CONFIDENCE, type SonarEvidence, type SuiteEvidence, type VerifyEvidence } from "./gatekeeper.ts";

export type FinalStatus = "VERIFIED" | "NEEDS_HUMAN" | "QUARANTINED" | "SONAR_UNAVAILABLE" | "TIME_UP";

export interface AttemptRecord {
  readonly attempt: number;
  readonly startedAt: string;
  readonly finishedAt: string;
  readonly proposal?: { readonly decision: string; readonly confidence: number; readonly summary: string; readonly reason: string };
  readonly commit?: string;
  readonly diff?: string;
  readonly verify?: VerifyEvidence;
  readonly suite?: SuiteEvidence;
  readonly sonar?: SonarEvidence;
  readonly outcome: string;
  readonly feedback: string | null;
}

export interface ReceiptInput {
  readonly shiftId: string;
  readonly testId: string;
  readonly slug: string;
  readonly status: FinalStatus;
  readonly reason: string;
  readonly diagnosis?: Diagnosis;
  readonly before: { readonly failures: number; readonly runs: number; readonly rate: number; readonly scoutRunId: string };
  readonly requiredReruns: number;
  readonly attempts: readonly AttemptRecord[];
  readonly branch?: string;
  readonly pr?: { readonly number: number; readonly url: string };
  readonly llm: { readonly model: string; readonly calls: number; readonly costUsd: number; readonly usdInrRate: number };
  readonly startedAt: string;
  readonly finishedAt: string;
  readonly logPath: string;
}

export function buildReceipt(r: ReceiptInput) {
  const last = r.attempts.at(-1);
  const verify = last?.verify;
  const after = verify
    ? {
        failures: verify.failures,
        missing: verify.missing,
        runs: verify.runs,
        requiredReruns: r.requiredReruns,
        display: `${verify.failures}/${verify.runs}`,
        confidenceTarget: TARGET_CONFIDENCE,
        // Only meaningful when every planned rerun passed.
        achievedConfidence: verify.failures === 0 && verify.missing === 0 && verify.runs >= verify.planned ? Number(achievedConfidence(r.before.rate, verify.runs).toFixed(4)) : null,
        passByLuckProbability: Number(passByLuckProbability(r.before.rate, verify.runs).toFixed(6)),
      }
    : null;
  const suite = last?.suite;
  const sonar = last?.sonar;
  return {
    schema: "flakehunter.proof-receipt/v1",
    shiftId: r.shiftId,
    testId: r.testId,
    status: r.status,
    reason: r.reason,
    generatedAt: new Date().toISOString(),
    rootCause: r.diagnosis ? { category: r.diagnosis.category, confidence: r.diagnosis.confidence, summary: r.diagnosis.summary, evidence: r.diagnosis.evidence, suspectedCode: r.diagnosis.suspectedCode } : null,
    before: { ...r.before, display: `${r.before.failures}/${r.before.runs}` },
    after,
    suite: suite
      ? { result: suite.regressions.length === 0 && suite.missingTests.length === 0 ? "PASS" : "FAIL", tests: suite.tests, regressions: suite.regressions, knownFlakyFailures: suite.knownFlakyFailures, missingTests: suite.missingTests }
      : { result: "NOT_RUN" },
    sonar: sonar ? { status: sonar.status, via: sonar.via ?? null, link: sonar.link ?? null, reason: sonar.reason ?? null, conditions: sonar.conditions ?? [], issues: sonar.issues ?? [] } : { status: "NOT_RUN" },
    fix: { branch: r.branch ?? null, commit: last?.commit ?? null, pullRequest: r.pr ?? null, diff: last?.diff ?? null },
    attempts: r.attempts.map((a) => ({ ...a, diff: a.diff ? (a.diff.length > 6000 ? `${a.diff.slice(0, 6000)}\n...[truncated]` : a.diff) : undefined })),
    attemptCount: r.attempts.filter((a) => a.proposal?.decision === "patch").length,
    llm: {
      model: r.llm.model,
      calls: r.llm.calls,
      costUsd: Number(r.llm.costUsd.toFixed(6)),
      costInr: Number((r.llm.costUsd * r.llm.usdInrRate).toFixed(4)),
      usdInrRate: r.llm.usdInrRate,
      rateSource: "fixed rate from scout.config.json nightShift.usdInrRate (not a live exchange rate)",
      costSource: "Omega spend-budget ledger (Omega list price x reported token usage)",
    },
    duration: { startedAt: r.startedAt, finishedAt: r.finishedAt, seconds: Math.round((Date.parse(r.finishedAt) - Date.parse(r.startedAt)) / 1000) },
    evidence: { log: r.logPath },
  };
}

export async function writeReceipt(receiptsDir: string, input: ReceiptInput): Promise<string> {
  await mkdir(receiptsDir, { recursive: true });
  const file = path.join(receiptsDir, `${input.slug}.json`);
  await writeFile(file, JSON.stringify(buildReceipt(input), null, 2) + "\n", "utf8");
  return file;
}
