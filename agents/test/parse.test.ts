import { describe, test } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { parseEventLine, parseReporterOutput, relativeTestFile } from "../src/parse.ts";

const ROOT = path.resolve("/repo");
const F = (name: string) => path.join(ROOT, "test", name);
const ev = (o: Record<string, unknown>) => JSON.stringify({ nesting: 0, file: null, kind: null, durationMs: null, skip: false, todo: false, error: null, ...o });

describe("parseEventLine", () => {
  test("accepts a reporter event", () => {
    const e = parseEventLine(ev({ type: "test:pass", name: "a", file: F("a.test.js"), kind: "test", durationMs: 1.5 }));
    assert.equal(e?.type, "test:pass");
    assert.equal(e?.durationMs, 1.5);
  });
  test("rejects non-JSON, unknown types and bad nesting", () => {
    assert.equal(parseEventLine("{not json"), undefined);
    assert.equal(parseEventLine(ev({ type: "test:diagnostic", name: "x" })), undefined);
    assert.equal(parseEventLine(ev({ type: "test:pass", name: "x", nesting: -1 })), undefined);
    assert.equal(parseEventLine(ev({ type: "test:pass", name: 7 })), undefined);
    assert.equal(parseEventLine("null"), undefined);
  });
});

describe("relativeTestFile", () => {
  test("makes paths relative to the repo with forward slashes", () => {
    assert.equal(relativeTestFile(F("a.test.js"), ROOT), "test/a.test.js");
  });
  test("keeps files outside the repo as given, and names a missing file", () => {
    assert.equal(relativeTestFile(null, ROOT), "<unknown>");
    const outside = path.resolve("/elsewhere/x.test.js");
    assert.equal(relativeTestFile(outside, ROOT), outside.replaceAll("\\", "/"));
  });
});

describe("parseReporterOutput", () => {
  test("one result per top-level test, with status, duration and error", () => {
    const text = [
      ev({ type: "test:start", name: "passes", file: F("a.test.js") }),
      ev({ type: "test:pass", name: "passes", file: F("a.test.js"), kind: "test", durationMs: 2 }),
      ev({ type: "test:start", name: "fails", file: F("a.test.js") }),
      ev({ type: "test:fail", name: "fails", file: F("a.test.js"), kind: "test", durationMs: 3, error: "6 !== 12" }),
    ].join("\n");
    const { results, malformedLines } = parseReporterOutput(text, ROOT);
    assert.equal(malformedLines, 0);
    assert.deepEqual(results, [
      { testId: "test/a.test.js > passes", file: "test/a.test.js", name: "passes", status: "pass", durationMs: 2, error: null },
      { testId: "test/a.test.js > fails", file: "test/a.test.js", name: "fails", status: "fail", durationMs: 3, error: "6 !== 12" },
    ]);
  });

  test("prefixes nested tests with their suite and leaves suites out", () => {
    const f = F("util.test.js");
    const text = [
      ev({ type: "test:start", name: "util", file: f }),
      ev({ type: "test:start", name: "add", nesting: 1, file: f }),
      ev({ type: "test:pass", name: "add", nesting: 1, file: f, kind: "test" }),
      ev({ type: "test:start", name: "clamp", nesting: 1, file: f }),
      ev({ type: "test:fail", name: "clamp", nesting: 1, file: f, kind: "test", error: "boom" }),
      ev({ type: "test:fail", name: "util", file: f, kind: "suite", error: "1 subtest failed" }),
    ].join("\n");
    const ids = parseReporterOutput(text, ROOT).results.map((r) => `${r.testId}:${r.status}`);
    assert.deepEqual(ids, ["test/util.test.js > util > add:pass", "test/util.test.js > util > clamp:fail"]);
  });

  test("a sibling suite replaces the earlier one at the same depth", () => {
    const f = F("s.test.js");
    const text = [
      ev({ type: "test:start", name: "first", file: f }),
      ev({ type: "test:start", name: "inner", nesting: 1, file: f }),
      ev({ type: "test:pass", name: "inner", nesting: 1, file: f, kind: "test" }),
      ev({ type: "test:pass", name: "first", file: f, kind: "suite" }),
      ev({ type: "test:start", name: "second", file: f }),
      ev({ type: "test:start", name: "inner", nesting: 1, file: f }),
      ev({ type: "test:pass", name: "inner", nesting: 1, file: f, kind: "test" }),
    ].join("\n");
    assert.deepEqual(parseReporterOutput(text, ROOT).results.map((r) => r.name), ["first > inner", "second > inner"]);
  });

  test("keeps suite stacks per file, so interleaved files do not mix names", () => {
    const text = [
      ev({ type: "test:start", name: "A", file: F("a.test.js") }),
      ev({ type: "test:start", name: "B", file: F("b.test.js") }),
      ev({ type: "test:start", name: "x", nesting: 1, file: F("a.test.js") }),
      ev({ type: "test:pass", name: "x", nesting: 1, file: F("a.test.js"), kind: "test" }),
    ].join("\n");
    assert.equal(parseReporterOutput(text, ROOT).results[0]?.testId, "test/a.test.js > A > x");
  });

  test("skip and todo count as skip, never as pass or fail", () => {
    const f = F("a.test.js");
    const text = [
      ev({ type: "test:pass", name: "skipped", file: f, kind: "test", skip: true }),
      ev({ type: "test:fail", name: "todo", file: f, kind: "test", todo: true, error: "not done" }),
    ].join("\n");
    assert.deepEqual(parseReporterOutput(text, ROOT).results.map((r) => [r.status, r.error]), [["skip", null], ["skip", null]]);
  });

  test("counts malformed lines (such as one cut off by a kill), skips blank lines and CRLF", () => {
    const f = F("a.test.js");
    const text = `${ev({ type: "test:pass", name: "ok", file: f, kind: "test" })}\r\n\r\n{"type":"test:pa`;
    const { results, malformedLines } = parseReporterOutput(text, ROOT);
    assert.equal(results.length, 1);
    assert.equal(malformedLines, 1);
  });

  test("empty output gives no results", () => {
    assert.deepEqual(parseReporterOutput("", ROOT), { results: [], malformedLines: 0 });
  });
});
