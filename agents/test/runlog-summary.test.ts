import { describe, test } from "node:test";
import assert from "node:assert/strict";
import type { TestResult, TestStatus } from "../src/parse.ts";
import { committedReruns, parseLog, rerunToLines, type LogLine, type RerunRecord } from "../src/runlog.ts";
import { summarize } from "../src/summary.ts";
import { hashSeed, rerunSeed, seededShuffle } from "../src/shuffle.ts";

const result = (testId: string, status: TestStatus, error: string | null = null): TestResult => ({
  testId,
  file: testId.split(" > ")[0]!,
  name: testId.split(" > ").slice(1).join(" > "),
  status,
  durationMs: 1,
  error,
});

const record = (rerun: number, attempt: string, results: TestResult[]): RerunRecord => ({
  runId: "run-x",
  rerun,
  attempt,
  seed: 1,
  order: ["test/a.test.js"],
  exitCode: results.some((r) => r.status === "fail") ? 1 : 0,
  timedOut: false,
  startedAt: `2026-12-22T10:00:${String(rerun).padStart(2, "0")}.000Z`,
  finishedAt: `2026-12-22T10:00:${String(rerun).padStart(2, "0")}.500Z`,
  malformedLines: 0,
  results,
});

const roundTrip = (lines: LogLine[]) => parseLog(lines.map((l) => JSON.stringify(l)).join("\n")).lines;

describe("run log", () => {
  test("a rerun is its test lines followed by one commit line with counts", () => {
    const lines = rerunToLines(record(1, "a1", [result("t > ok", "pass"), result("t > bad", "fail", "boom")]));
    assert.deepEqual(lines.map((l) => l.type), ["test", "test", "rerun"]);
    const commit = lines.at(-1);
    assert.ok(commit?.type === "rerun");
    assert.deepEqual(commit.counts, { pass: 1, fail: 1, skip: 0 });
    for (const l of lines) assert.equal(l.type !== "event" && l.startedAt, "2026-12-22T10:00:01.000Z");
  });

  test("parseLog ignores a line cut off mid-write and counts it", () => {
    const text = rerunToLines(record(1, "a1", [result("t > ok", "pass")])).map((l) => JSON.stringify(l)).join("\n") + '\n{"type":"test","rer';
    const { lines, malformedLines } = parseLog(text);
    assert.equal(lines.length, 2);
    assert.equal(malformedLines, 1);
  });

  test("test lines of an attempt without a commit line are ignored", () => {
    const committed = rerunToLines(record(1, "a1", [result("t > ok", "pass")]));
    const killed = rerunToLines(record(2, "a2", [result("t > ok", "fail")])).filter((l) => l.type === "test");
    const reruns = committedReruns(roundTrip([...committed, ...killed]));
    assert.deepEqual(reruns.map((r) => r.rerun.rerun), [1]);
  });

  test("a rerun committed twice (crash before Omega's checkpoint) counts once: the later attempt wins", () => {
    const first = rerunToLines(record(1, "first", [result("t > x", "fail", "old")]));
    const second = rerunToLines(record(1, "second", [result("t > x", "pass")]));
    const reruns = committedReruns(roundTrip([...first, ...second]));
    assert.equal(reruns.length, 1);
    assert.equal(reruns[0]?.rerun.attempt, "second");
    assert.deepEqual(reruns[0]?.tests.map((t) => t.status), ["pass"]);
  });
});

describe("summary", () => {
  const lines = roundTrip([
    ...rerunToLines(record(1, "a", [result("f > flaky", "pass"), result("f > stable", "pass"), result("f > broken", "fail", "E1"), result("f > skipped", "skip")])),
    ...rerunToLines(record(2, "b", [result("f > flaky", "fail", "E2"), result("f > stable", "pass"), result("f > broken", "fail", "E1"), result("f > skipped", "skip")])),
    ...rerunToLines(record(3, "c", [result("f > flaky", "pass"), result("f > stable", "pass"), result("f > broken", "fail", "E3"), result("f > skipped", "skip")])),
    ...rerunToLines(record(4, "d", [result("f > flaky", "fail", "E2"), result("f > stable", "pass"), result("f > broken", "fail", "E4")])),
  ]);
  const summary = summarize(lines, { runId: "run-x", plannedReruns: 5, now: new Date("2026-12-22T11:00:00Z") });
  const byId = new Map(summary.tests.map((t) => [t.testId, t]));

  test("failure rate per test is failures / runs, skips excluded", () => {
    assert.equal(byId.get("f > flaky")?.failureRate, 0.5);
    assert.equal(byId.get("f > broken")?.failureRate, 1);
    assert.equal(byId.get("f > stable")?.failureRate, 0);
    assert.deepEqual([byId.get("f > skipped")?.runs, byId.get("f > skipped")?.skips], [0, 3]);
  });

  test("classifies flaky, failing, stable and skipped", () => {
    assert.deepEqual(
      ["flaky", "broken", "stable", "skipped"].map((n) => byId.get(`f > ${n}`)?.classification),
      ["flaky", "failing", "stable", "skipped"],
    );
    assert.deepEqual(summary.totals, { tests: 4, flaky: 1, failing: 1, stable: 1, skipped: 1 });
  });

  test("records failed rerun numbers and up to 3 distinct errors", () => {
    assert.deepEqual(byId.get("f > flaky")?.failedReruns, [2, 4]);
    assert.deepEqual(byId.get("f > flaky")?.sampleErrors, ["E2"]);
    assert.deepEqual(byId.get("f > broken")?.sampleErrors, ["E1", "E3", "E4"]);
  });

  test("run-level fields: counts, time span, sorted by failure rate", () => {
    assert.equal(summary.completedReruns, 4);
    assert.equal(summary.plannedReruns, 5);
    assert.equal(summary.firstRerunStartedAt, "2026-12-22T10:00:01.000Z");
    assert.equal(summary.lastRerunFinishedAt, "2026-12-22T10:00:04.500Z");
    assert.deepEqual(summary.tests.map((t) => t.testId), ["f > broken", "f > flaky", "f > skipped", "f > stable"]);
  });

  test("a rerun whose process reported nothing is counted as without results", () => {
    const s = summarize(roundTrip(rerunToLines(record(1, "z", []))), { runId: "run-x", plannedReruns: 1 });
    assert.equal(s.completedReruns, 1);
    assert.equal(s.rerunsWithoutResults, 1);
    assert.equal(s.tests.length, 0);
  });
});

describe("seeded shuffle", () => {
  const files = ["a", "b", "c", "d", "e", "f", "g"];
  test("same seed, same order; result is a permutation", () => {
    assert.deepEqual(seededShuffle(files, 42), seededShuffle(files, 42));
    assert.deepEqual([...seededShuffle(files, 42)].sort(), files);
    assert.deepEqual(files, ["a", "b", "c", "d", "e", "f", "g"]);
  });
  test("different reruns of a run get different seeds and, across reruns, different orders", () => {
    const orders = new Set(Array.from({ length: 20 }, (_, i) => seededShuffle(files, rerunSeed("run-x", i + 1)).join("")));
    assert.ok(orders.size > 10);
    assert.notEqual(rerunSeed("run-x", 1), rerunSeed("run-x", 2));
    assert.equal(hashSeed(""), 0x811c9dc5);
  });
});
