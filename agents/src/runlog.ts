// The runs/<run-id>.jsonl log: append-only, one JSON object per line.
//
// Each rerun attempt appends all of its `test` lines and then one `rerun` line in a single write. The `rerun` line
// is the commit marker: test lines whose attempt has no `rerun` line (the process died mid-rerun, or mid-write) are
// ignored. If a rerun is committed here but the process dies before Omega saves the checkpoint, Omega re-runs that
// rerun on resume; the later attempt then wins. Nothing is ever deleted from the log.
import { appendFile, readFile } from "node:fs/promises";
import type { TestResult, TestStatus } from "./parse.ts";

export interface TestLine {
  readonly type: "test";
  readonly runId: string;
  /** 1-based rerun number. */
  readonly rerun: number;
  readonly attempt: string;
  readonly testId: string;
  readonly file: string;
  readonly name: string;
  readonly status: TestStatus;
  readonly durationMs: number | null;
  readonly error: string | null;
  /** When the rerun this result belongs to started and finished (ISO-8601). */
  readonly startedAt: string;
  readonly finishedAt: string;
}

export interface RerunLine {
  readonly type: "rerun";
  readonly runId: string;
  readonly rerun: number;
  readonly attempt: string;
  readonly seed: number;
  /** Test files in the order they were loaded for this rerun. */
  readonly order: readonly string[];
  readonly exitCode: number | null;
  readonly timedOut: boolean;
  readonly startedAt: string;
  readonly finishedAt: string;
  readonly counts: { readonly pass: number; readonly fail: number; readonly skip: number };
  readonly malformedLines: number;
  /** Tail of the test process's stderr, only when it exited without reporting any test. */
  readonly stderrTail?: string;
}

/** A night-shift step (diagnosis, fix, gate decision, ...): everything that is not a test result. */
export interface EventLine {
  readonly type: "event";
  readonly ts: string;
  readonly shiftId: string;
  readonly cycle: number;
  readonly phase: string;
  readonly kind: string;
  readonly testId?: string;
  readonly data?: unknown;
}

export type LogLine = TestLine | RerunLine | EventLine;

export async function appendEvent(logPath: string, event: Omit<EventLine, "type" | "ts">): Promise<void> {
  const line: EventLine = { type: "event", ts: new Date().toISOString(), ...event };
  await appendFile(logPath, JSON.stringify(line) + "\n", "utf8");
}

export interface RerunRecord {
  readonly runId: string;
  readonly rerun: number;
  readonly attempt: string;
  readonly seed: number;
  readonly order: readonly string[];
  readonly exitCode: number | null;
  readonly timedOut: boolean;
  readonly startedAt: string;
  readonly finishedAt: string;
  readonly malformedLines: number;
  readonly stderrTail?: string;
  readonly results: readonly TestResult[];
}

export function rerunToLines(record: RerunRecord): LogLine[] {
  const base = { runId: record.runId, rerun: record.rerun, attempt: record.attempt, startedAt: record.startedAt, finishedAt: record.finishedAt };
  const tests: TestLine[] = record.results.map((r) => ({ type: "test", ...base, testId: r.testId, file: r.file, name: r.name, status: r.status, durationMs: r.durationMs, error: r.error }));
  const counts = { pass: 0, fail: 0, skip: 0 };
  for (const r of record.results) counts[r.status]++;
  const commit: RerunLine = {
    type: "rerun",
    ...base,
    seed: record.seed,
    order: record.order,
    exitCode: record.exitCode,
    timedOut: record.timedOut,
    counts,
    malformedLines: record.malformedLines,
    ...(record.stderrTail !== undefined ? { stderrTail: record.stderrTail } : {}),
  };
  return [...tests, commit];
}

/** Appends one rerun (its test lines, then its commit line) in a single write. */
export async function appendRerun(logPath: string, record: RerunRecord): Promise<void> {
  const text = rerunToLines(record).map((l) => JSON.stringify(l)).join("\n") + "\n";
  await appendFile(logPath, text, "utf8");
}

export interface ParsedLog {
  readonly lines: LogLine[];
  readonly malformedLines: number;
}

export function parseLog(text: string): ParsedLog {
  const lines: LogLine[] = [];
  let malformedLines = 0;
  for (const raw of text.split(/\r?\n/)) {
    if (raw.trim() === "") continue;
    try {
      const v = JSON.parse(raw) as Partial<LogLine>;
      if ((v.type === "test" || v.type === "rerun") && typeof v.rerun === "number" && typeof v.attempt === "string") lines.push(v as LogLine);
      else if (v.type === "event" && typeof (v as Partial<EventLine>).kind === "string") lines.push(v as LogLine);
      else malformedLines++;
    } catch {
      malformedLines++;
    }
  }
  return { lines, malformedLines };
}

export async function readLog(logPath: string): Promise<ParsedLog> {
  try {
    return parseLog(await readFile(logPath, "utf8"));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return { lines: [], malformedLines: 0 };
    throw error;
  }
}

export interface CommittedRerun {
  readonly rerun: RerunLine;
  readonly tests: readonly TestLine[];
}

/**
 * The committed attempt of each rerun number, in rerun order. For a rerun committed more than once (see the note at
 * the top of this file), the attempt whose commit line comes last in the log wins.
 */
export function committedReruns(lines: readonly LogLine[], runId?: string): CommittedRerun[] {
  if (runId !== undefined) lines = lines.filter((l) => l.type !== "event" && l.runId === runId);
  const winner = new Map<number, RerunLine>();
  for (const line of lines) if (line.type === "rerun") winner.set(line.rerun, line);
  const tests = new Map<string, TestLine[]>();
  for (const line of lines) {
    if (line.type !== "test") continue;
    const w = winner.get(line.rerun);
    if (!w || w.attempt !== line.attempt) continue;
    const key = `${line.rerun}`;
    const list = tests.get(key) ?? [];
    list.push(line);
    tests.set(key, list);
  }
  return [...winner.values()].sort((a, b) => a.rerun - b.rerun).map((rerun) => ({ rerun, tests: tests.get(`${rerun.rerun}`) ?? [] }));
}
