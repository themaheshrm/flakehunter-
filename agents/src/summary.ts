// Builds runs/<run-id>-summary.json from the committed reruns in the log. Pure; tested in test/summary.test.ts.
import { committedReruns, type LogLine } from "./runlog.ts";

/** `flaky`: both passed and failed. `failing`: failed every run it ran. `stable`: never failed. `skipped`: only ever skipped. */
export type TestClassification = "flaky" | "failing" | "stable" | "skipped";

export interface TestSummary {
  readonly testId: string;
  readonly file: string;
  readonly name: string;
  /** Reruns in which the test reported a pass or a fail (skips are not counted as runs). */
  readonly runs: number;
  readonly passes: number;
  readonly failures: number;
  readonly skips: number;
  /** failures / runs, rounded to 4 decimal places; 0 when it never ran. */
  readonly failureRate: number;
  readonly classification: TestClassification;
  /** Rerun numbers that failed, in order. */
  readonly failedReruns: readonly number[];
  /** Up to 3 distinct failure messages, as the test runner reported them. */
  readonly sampleErrors: readonly string[];
}

export interface RunSummary {
  readonly runId: string;
  readonly generatedAt: string;
  readonly plannedReruns: number;
  readonly completedReruns: number;
  /** Reruns whose test process exited without reporting any test (crash, timeout before any output). */
  readonly rerunsWithoutResults: number;
  readonly firstRerunStartedAt: string | null;
  readonly lastRerunFinishedAt: string | null;
  readonly totals: { readonly tests: number; readonly flaky: number; readonly failing: number; readonly stable: number; readonly skipped: number };
  /** Sorted by failure rate (highest first), then test id. */
  readonly tests: readonly TestSummary[];
}

function classify(passes: number, failures: number): TestClassification {
  if (passes + failures === 0) return "skipped";
  if (failures === 0) return "stable";
  if (passes === 0) return "failing";
  return "flaky";
}

export function summarize(lines: readonly LogLine[], options: { runId: string; plannedReruns: number; now?: Date }): RunSummary {
  // Only this run's reruns: a night-shift log holds several Scout cycles and verification runs.
  const reruns = committedReruns(lines, options.runId);
  const acc = new Map<string, { file: string; name: string; passes: number; failures: number; skips: number; failedReruns: number[]; errors: string[] }>();

  for (const { tests } of reruns) {
    for (const t of tests) {
      let a = acc.get(t.testId);
      if (!a) {
        a = { file: t.file, name: t.name, passes: 0, failures: 0, skips: 0, failedReruns: [], errors: [] };
        acc.set(t.testId, a);
      }
      if (t.status === "pass") a.passes++;
      else if (t.status === "skip") a.skips++;
      else {
        a.failures++;
        a.failedReruns.push(t.rerun);
        if (t.error && a.errors.length < 3 && !a.errors.includes(t.error)) a.errors.push(t.error);
      }
    }
  }

  const tests: TestSummary[] = [...acc.entries()].map(([testId, a]) => {
    const runs = a.passes + a.failures;
    return {
      testId,
      file: a.file,
      name: a.name,
      runs,
      passes: a.passes,
      failures: a.failures,
      skips: a.skips,
      failureRate: runs === 0 ? 0 : Math.round((a.failures / runs) * 10_000) / 10_000,
      classification: classify(a.passes, a.failures),
      failedReruns: a.failedReruns,
      sampleErrors: a.errors,
    };
  });
  tests.sort((x, y) => y.failureRate - x.failureRate || x.testId.localeCompare(y.testId));

  const count = (c: TestClassification) => tests.filter((t) => t.classification === c).length;
  const starts = reruns.map((r) => r.rerun.startedAt).sort();
  const ends = reruns.map((r) => r.rerun.finishedAt).sort();

  return {
    runId: options.runId,
    generatedAt: (options.now ?? new Date()).toISOString(),
    plannedReruns: options.plannedReruns,
    completedReruns: reruns.length,
    rerunsWithoutResults: reruns.filter((r) => r.tests.length === 0).length,
    firstRerunStartedAt: starts[0] ?? null,
    lastRerunFinishedAt: ends.at(-1) ?? null,
    totals: { tests: tests.length, flaky: count("flaky"), failing: count("failing"), stable: count("stable"), skipped: count("skipped") },
    tests,
  };
}
