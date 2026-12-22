// Turns Scout's rerun log into the evidence a Diagnostician gets for one test, and checks the Diagnostician's
// citations against it. Pure; tested in test/evidence.test.ts.
import { committedReruns, type LogLine } from "./runlog.ts";

export interface OrderEffect {
  /** Another test file. */
  readonly file: string;
  /** Reruns where `file` was loaded before the target's file, and how many of those the target failed. */
  readonly before: { readonly runs: number; readonly failures: number };
  readonly after: { readonly runs: number; readonly failures: number };
}

export interface TestEvidence {
  readonly testId: string;
  readonly file: string;
  readonly scoutRunId: string;
  readonly runs: number;
  readonly failures: number;
  readonly failureRate: number;
  /** Every rerun the test ran in: number and status. */
  readonly reruns: readonly { readonly rerun: number; readonly status: "pass" | "fail" }[];
  /** Up to 5 failing reruns with the runner's exact error output and the file order of that rerun. */
  readonly failingRuns: readonly { readonly rerun: number; readonly error: string | null; readonly order: readonly string[]; readonly durationMs: number | null }[];
  /** Failure counts split by whether each other file loaded before or after the target's file. */
  readonly orderEffects: readonly OrderEffect[];
  readonly durations: { readonly passMedianMs: number | null; readonly failMedianMs: number | null };
}

const median = (xs: number[]): number | null => {
  if (xs.length === 0) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
};

export function buildTestEvidence(lines: readonly LogLine[], scoutRunId: string, testId: string): TestEvidence {
  const reruns = committedReruns(lines, scoutRunId);
  const rows: { rerun: number; status: "pass" | "fail"; error: string | null; order: readonly string[]; durationMs: number | null }[] = [];
  let file = testId.split(" > ")[0] ?? testId;
  for (const { rerun, tests } of reruns) {
    const t = tests.find((x) => x.testId === testId);
    if (!t || t.status === "skip") continue;
    file = t.file;
    rows.push({ rerun: rerun.rerun, status: t.status, error: t.error, order: rerun.order, durationMs: t.durationMs });
  }
  const failures = rows.filter((r) => r.status === "fail");

  const others = new Set<string>();
  for (const r of rows) for (const f of r.order) if (f !== file) others.add(f);
  const orderEffects: OrderEffect[] = [...others].sort().map((other) => {
    const before = { runs: 0, failures: 0 };
    const after = { runs: 0, failures: 0 };
    for (const r of rows) {
      const i = r.order.indexOf(other);
      const j = r.order.indexOf(file);
      if (i < 0 || j < 0) continue;
      const bucket = i < j ? before : after;
      bucket.runs++;
      if (r.status === "fail") bucket.failures++;
    }
    return { file: other, before, after };
  });

  return {
    testId,
    file,
    scoutRunId,
    runs: rows.length,
    failures: failures.length,
    failureRate: rows.length ? Math.round((failures.length / rows.length) * 10_000) / 10_000 : 0,
    reruns: rows.map((r) => ({ rerun: r.rerun, status: r.status })),
    failingRuns: failures.slice(0, 5).map((r) => ({ rerun: r.rerun, error: r.error, order: r.order, durationMs: r.durationMs })),
    orderEffects,
    durations: {
      passMedianMs: median(rows.filter((r) => r.status === "pass" && r.durationMs !== null).map((r) => r.durationMs!)),
      failMedianMs: median(failures.filter((r) => r.durationMs !== null).map((r) => r.durationMs!)),
    },
  };
}

export const ROOT_CAUSES = ["shared_state", "test_order", "timing", "randomness", "network", "other"] as const;
export type RootCause = (typeof ROOT_CAUSES)[number];

export interface Diagnosis {
  readonly category: RootCause;
  readonly confidence: number;
  readonly summary: string;
  readonly evidence: readonly { readonly claim: string; readonly reruns: readonly number[]; readonly statistic?: string }[];
  readonly suspectedCode: readonly { readonly path: string; readonly reason: string }[];
}

/** JSON Schema for the Diagnostician's reply, enforced by Omega's runJson. */
export const DIAGNOSIS_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["category", "confidence", "summary", "evidence", "suspectedCode"],
  properties: {
    category: { type: "string", enum: [...ROOT_CAUSES] },
    confidence: { type: "number", minimum: 0, maximum: 1 },
    summary: { type: "string", minLength: 10, maxLength: 1200 },
    evidence: {
      type: "array",
      minItems: 1,
      maxItems: 8,
      items: {
        type: "object",
        additionalProperties: false,
        required: ["claim", "reruns"],
        properties: {
          claim: { type: "string", minLength: 5, maxLength: 600 },
          reruns: { type: "array", items: { type: "integer", minimum: 1 }, maxItems: 50 },
          statistic: { type: "string", maxLength: 300 },
        },
      },
    },
    suspectedCode: {
      type: "array",
      maxItems: 5,
      items: { type: "object", additionalProperties: false, required: ["path", "reason"], properties: { path: { type: "string" }, reason: { type: "string" } } },
    },
  },
} as const;

/**
 * Beyond the schema: every cited rerun must be one the test actually ran in, and at least one evidence item must cite
 * a rerun where it failed. Returns the problems found (empty when the citations hold).
 */
export function checkCitations(diagnosis: Diagnosis, evidence: TestEvidence): string[] {
  const ran = new Map(evidence.reruns.map((r) => [r.rerun, r.status]));
  const problems: string[] = [];
  for (const [i, e] of diagnosis.evidence.entries()) {
    const unknown = e.reruns.filter((n) => !ran.has(n));
    if (unknown.length) problems.push(`evidence[${i}] cites rerun(s) ${unknown.join(", ")}, which are not in the data (the test ran in reruns ${[...ran.keys()].join(", ")})`);
  }
  if (!diagnosis.evidence.some((e) => e.reruns.some((n) => ran.get(n) === "fail"))) {
    problems.push(`no evidence item cites a failing rerun (failing reruns: ${evidence.reruns.filter((r) => r.status === "fail").map((r) => r.rerun).join(", ")})`);
  }
  return problems;
}
