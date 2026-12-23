import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { buildTestEvidence, checkCitations, type Diagnosis } from "../src/evidence.ts";
import { changedLineCount, guardPatch, normalizeRelPath, type FixProposal } from "../src/fixer-guard.ts";
import { isTransientLlmError } from "../src/llm.ts";
import { slugForTest } from "../src/git.ts";
import { rerunToLines, type LogLine } from "../src/runlog.ts";
import type { TestStatus } from "../src/parse.ts";

const PRICING = `import { getPrice } from "../src/pricing.js";\ntest("book costs its catalog price", () => {\n  assert.equal(getPrice("book"), 12);\n});\n`;
const SRC = `export function applyCoupon(sku, pct) {\n  const d = getPrice(sku) * (100 - pct) / 100;\n  priceCache.set(sku, d);\n  return d;\n}\n`;

const files = new Map<string, string | undefined>([
  ["test/pricing.test.js", PRICING],
  ["src/pricing.js", SRC],
]);
const proposal = (changes: FixProposal["changes"], decision: FixProposal["decision"] = "patch"): FixProposal => ({ decision, confidence: 0.9, reason: "because", summary: "fix it", changes });
const guard = (p: FixProposal) => guardPatch({ proposal: p, currentFiles: files, targetFile: "test/pricing.test.js", targetTestName: "book costs its catalog price" });

describe("guardPatch", () => {
  test("accepts a small fix in src", () => {
    assert.deepEqual(guard(proposal([{ path: "src/pricing.js", content: SRC.replace("  priceCache.set(sku, d);\n", "") }])), []);
  });
  test("rejects paths outside the repo, new files and non-source files", () => {
    assert.match(guard(proposal([{ path: "../backend/app.py", content: "x" }]))[0]!, /inside the target repo/);
    assert.ok(guard(proposal([{ path: "src/new.js", content: "x" }])).some((p) => /does not exist/.test(p)));
    assert.ok(guard(proposal([{ path: "package.json", content: "{}" }])).some((p) => /only existing \.js/.test(p)));
  });
  test("rejects skipping or deleting the target test", () => {
    assert.ok(guard(proposal([{ path: "test/pricing.test.js", content: PRICING.replace('test("book', 'test.skip("book') }])).some((p) => /skip\/only\/todo/.test(p)));
    assert.ok(guard(proposal([{ path: "test/pricing.test.js", content: PRICING.replace("book costs its catalog price", "renamed") }])).some((p) => /must still exist/.test(p)));
    assert.ok(guard(proposal([{ path: "test/pricing.test.js", content: PRICING.replace("() =>", "{ skip: true }, () =>") }])).some((p) => /skip/.test(p)));
  });
  test("rejects unchanged files, duplicates, empty patches and big rewrites", () => {
    assert.ok(guard(proposal([{ path: "src/pricing.js", content: SRC }])).some((p) => /unchanged/.test(p)));
    assert.deepEqual(guard(proposal([])), ["decision is 'patch' but no files are changed"]);
    const big = SRC + Array.from({ length: 70 }, (_, i) => `// line ${i}`).join("\n");
    assert.ok(guard(proposal([{ path: "src/pricing.js", content: big }])).some((p) => /at most 60/.test(p)));
    assert.ok(guard(proposal([{ path: "src/pricing.js", content: SRC + "//a" }, { path: "./src/pricing.js", content: SRC + "//b" }])).some((p) => /changed twice/.test(p)));
  });
  test("a quarantine proposal is not checked as a patch", () => {
    assert.deepEqual(guard(proposal([], "quarantine")), []);
  });
  test("helpers: path normalization and changed-line counting", () => {
    assert.equal(normalizeRelPath("./src\\a.js"), "src/a.js");
    assert.equal(normalizeRelPath("src/../../x.js"), undefined);
    assert.equal(normalizeRelPath("C:/x.js"), undefined);
    assert.equal(changedLineCount("a\nb\nc", "a\nB\nc"), 2);
    assert.equal(changedLineCount("a\nb", "a\nb"), 0);
  });
});

const T = "test/pricing.test.js > book costs its catalog price";
const lineFor = (rerun: number, status: TestStatus, order: string[]): LogLine[] =>
  rerunToLines({
    runId: "s-c1-scout",
    rerun,
    attempt: `a${rerun}`,
    seed: rerun,
    order,
    exitCode: status === "fail" ? 1 : 0,
    timedOut: false,
    startedAt: "2026-12-22T10:00:00.000Z",
    finishedAt: "2026-12-22T10:00:01.000Z",
    malformedLines: 0,
    results: [{ testId: T, file: "test/pricing.test.js", name: "book costs its catalog price", status, durationMs: 1, error: status === "fail" ? "6 !== 12" : null }],
  });

describe("buildTestEvidence and checkCitations", () => {
  const lines = [
    ...lineFor(1, "fail", ["test/coupon.test.js", "test/pricing.test.js"]),
    ...lineFor(2, "pass", ["test/pricing.test.js", "test/coupon.test.js"]),
    ...lineFor(3, "fail", ["test/coupon.test.js", "test/pricing.test.js"]),
    ...lineFor(4, "pass", ["test/pricing.test.js", "test/coupon.test.js"]),
    ...rerunToLines({ runId: "other-run", rerun: 1, attempt: "x", seed: 0, order: [], exitCode: 1, timedOut: false, startedAt: "", finishedAt: "", malformedLines: 0, results: [{ testId: T, file: "test/pricing.test.js", name: "x", status: "fail", durationMs: 1, error: "e" }] }),
  ];
  const ev = buildTestEvidence(lines, "s-c1-scout", T);

  test("counts only the given Scout run, with failing reruns and their file order", () => {
    assert.equal(ev.runs, 4);
    assert.equal(ev.failures, 2);
    assert.equal(ev.failureRate, 0.5);
    assert.deepEqual(ev.failingRuns.map((f) => f.rerun), [1, 3]);
    assert.equal(ev.failingRuns[0]?.error, "6 !== 12");
  });
  test("order table: failure counts by whether each file loaded before or after the test's file", () => {
    assert.deepEqual(ev.orderEffects, [{ file: "test/coupon.test.js", before: { runs: 2, failures: 2 }, after: { runs: 2, failures: 0 } }]);
  });
  const diagnosis = (reruns: number[]): Diagnosis => ({ category: "shared_state", confidence: 0.9, summary: "coupon mutates the cache", evidence: [{ claim: "fails after coupon", reruns }], suspectedCode: [] });
  test("citations of real failing reruns pass", () => {
    assert.deepEqual(checkCitations(diagnosis([1, 3]), ev), []);
  });
  test("invented reruns and citations without a failing rerun are refused", () => {
    assert.match(checkCitations(diagnosis([1, 99]), ev)[0]!, /99/);
    assert.match(checkCitations(diagnosis([2, 4]), ev)[0]!, /no evidence item cites a failing rerun/);
  });
});

describe("misc", () => {
  test("transient LLM errors are recognized; others are not", () => {
    assert.ok(isTransientLlmError(Object.assign(new Error("Too Many Requests"), { status: 429 })));
    assert.ok(isTransientLlmError(new Error("RESOURCE_EXHAUSTED: quota exceeded")));
    assert.ok(isTransientLlmError(new Error("fetch failed")));
    assert.ok(isTransientLlmError(new Error("Model provider gemini:x stream ended before a finish_reason or [DONE] (chat.completions): the answer is incomplete.")));
    assert.ok(isTransientLlmError(Object.assign(new Error("x"), { status: 503 })));
    assert.ok(!isTransientLlmError(Object.assign(new Error("API key not valid"), { status: 400 })));
  });
  test("branch slugs are safe and stable", () => {
    assert.equal(slugForTest(T), "pricing-book-costs-its-catalog-price");
    assert.equal(slugForTest("test/util.test.js > util > add sums two numbers"), "util-util-add-sums-two-numbers");
  });
});

describe("parseWorktreeList", () => {
  test("reads paths and branches from git worktree list --porcelain", async () => {
    const { parseWorktreeList } = await import("../src/git.ts");
    const out = parseWorktreeList("worktree C:/repo\nHEAD abc\nbranch refs/heads/main\n\nworktree C:/w/x\nHEAD def\nbranch refs/heads/flakehunter/x\n\nworktree C:/other\nHEAD 123\ndetached\n");
    assert.deepEqual(out, [{ path: "C:/repo", branch: "main" }, { path: "C:/w/x", branch: "flakehunter/x" }, { path: "C:/other" }]);
  });
});
