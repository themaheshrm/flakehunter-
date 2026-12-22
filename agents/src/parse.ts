// Parses the NDJSON written by src/ndjson-reporter.mjs into one result per test.
// Pure: no I/O, so it is unit-tested directly (test/parse.test.ts).
import path from "node:path";

export type TestStatus = "pass" | "fail" | "skip";

export interface ReporterEvent {
  readonly type: "test:start" | "test:pass" | "test:fail";
  readonly name: string;
  readonly nesting: number;
  readonly file: string | null;
  readonly kind: string | null;
  readonly durationMs: number | null;
  readonly skip: boolean;
  readonly todo: boolean;
  readonly error: string | null;
}

export interface TestResult {
  /** Stable id: `<file relative to the target repo> > <suite> > <test>`, with forward slashes. */
  readonly testId: string;
  readonly file: string;
  /** Suite path and test name joined with " > ". */
  readonly name: string;
  readonly status: TestStatus;
  readonly durationMs: number | null;
  readonly error: string | null;
}

export interface ParseResult {
  readonly results: TestResult[];
  /** Lines that were not valid reporter events (for example a line cut off by a kill). */
  readonly malformedLines: number;
}

const EVENT_TYPES = new Set(["test:start", "test:pass", "test:fail"]);

export function parseEventLine(line: string): ReporterEvent | undefined {
  let value: unknown;
  try {
    value = JSON.parse(line);
  } catch {
    return undefined;
  }
  if (typeof value !== "object" || value === null) return undefined;
  const v = value as Record<string, unknown>;
  if (typeof v.type !== "string" || !EVENT_TYPES.has(v.type)) return undefined;
  if (typeof v.name !== "string" || typeof v.nesting !== "number" || !Number.isInteger(v.nesting) || v.nesting < 0) return undefined;
  return {
    type: v.type as ReporterEvent["type"],
    name: v.name,
    nesting: v.nesting,
    file: typeof v.file === "string" ? v.file : null,
    kind: typeof v.kind === "string" ? v.kind : null,
    durationMs: typeof v.durationMs === "number" ? v.durationMs : null,
    skip: v.skip === true,
    todo: v.todo === true,
    error: typeof v.error === "string" ? v.error : null,
  };
}

/** Path of `file` relative to `rootDir`, with forward slashes; `<unknown>` when the reporter gave none. */
export function relativeTestFile(file: string | null, rootDir: string): string {
  if (!file) return "<unknown>";
  const rel = path.relative(rootDir, file);
  return (rel === "" || rel.startsWith("..") || path.isAbsolute(rel) ? file : rel).split(path.sep).join("/").replaceAll("\\", "/");
}

/**
 * Turns reporter NDJSON into one result per test. Suites (`kind: "suite"`) are not tests and are left out, but
 * their names prefix the tests inside them. Names are rebuilt from the `test:start` stack per file, which is
 * exact for the sequential runs Scout makes (`--test-concurrency` is not raised).
 */
export function parseReporterOutput(text: string, rootDir: string): ParseResult {
  const results: TestResult[] = [];
  let malformedLines = 0;
  const stacks = new Map<string, string[]>();

  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (line === "") continue;
    const event = parseEventLine(line);
    if (!event) {
      malformedLines++;
      continue;
    }
    const file = relativeTestFile(event.file, rootDir);
    let stack = stacks.get(file);
    if (!stack) {
      stack = [];
      stacks.set(file, stack);
    }
    if (event.type === "test:start") {
      stack.length = event.nesting;
      stack[event.nesting] = event.name;
      continue;
    }
    if (event.kind === "suite") continue;
    const parents = stack.slice(0, event.nesting);
    const name = [...parents, event.name].join(" > ");
    const status: TestStatus = event.skip || event.todo ? "skip" : event.type === "test:pass" ? "pass" : "fail";
    results.push({
      testId: `${file} > ${name}`,
      file,
      name,
      status,
      durationMs: event.durationMs,
      error: status === "fail" ? event.error : null,
    });
  }
  return { results, malformedLines };
}
