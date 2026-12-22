// Runs the real target-repo suite (no mocks) to check discovery, the entry-module ordering and parsing end to end.
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { discoverTestFiles, runTestsOnce } from "../src/test-runner.ts";

const TARGET = path.resolve(fileURLToPath(new URL("../../target-repo", import.meta.url)));
const status = async (files: string[]) => {
  const run = await runTestsOnce({ targetDir: TARGET, files, timeoutMs: 30_000 });
  return new Map(run.results.map((r) => [r.testId, r.status]));
};

describe("runTestsOnce against target-repo", () => {
  test("discovers every test file", async () => {
    assert.deepEqual(await discoverTestFiles(TARGET, "test"), [
      "test/codes.test.js",
      "test/coupon.test.js",
      "test/migrate.test.js",
      "test/pricing.test.js",
      "test/quote.test.js",
      "test/report.test.js",
      "test/util.test.js",
    ]);
  });

  test("reports all 13 tests with suite-qualified ids", async () => {
    const files = await discoverTestFiles(TARGET, "test");
    const run = await runTestsOnce({ targetDir: TARGET, files, timeoutMs: 30_000 });
    assert.equal(run.results.length, 13);
    assert.equal(run.malformedLines, 0);
    assert.ok(run.results.some((r) => r.testId === "test/util.test.js > util > chunk splits arrays"));
  });

  test("load order is honoured: coupon before pricing breaks the shared price cache", async () => {
    assert.equal((await status(["test/coupon.test.js", "test/pricing.test.js"])).get("test/pricing.test.js > book costs its catalog price"), "fail");
    assert.equal((await status(["test/pricing.test.js", "test/coupon.test.js"])).get("test/pricing.test.js > book costs its catalog price"), "pass");
  });

  test("load order is honoured: report passes only after migrate", async () => {
    assert.equal((await status(["test/report.test.js", "test/migrate.test.js"])).get("test/report.test.js > report lists the users table"), "fail");
    assert.equal((await status(["test/migrate.test.js", "test/report.test.js"])).get("test/report.test.js > report lists the users table"), "pass");
  });
});
