// Runs the target repo's real test suite once, in a shuffled file order, and returns what the test runner reported.
//
// Node's runner sorts test files when they share one process (--experimental-test-isolation=none), so the files
// are not passed on the command line. Instead a generated entry module imports them one by one in the shuffled
// order; node:test registers and runs tests in import order. All files share one process, so module-level state
// and test order really interact, as they do in a real flaky suite.
import { spawn } from "node:child_process";
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseReporterOutput, type TestResult } from "./parse.ts";

const REPORTER_PATH = fileURLToPath(new URL("./ndjson-reporter.mjs", import.meta.url));

export interface TestRunOptions {
  /** Root of the target repo; the test process runs with it as its working directory. */
  readonly targetDir: string;
  /** Test files, relative to `targetDir`, in the order to load them. */
  readonly files: readonly string[];
  /** The test process is killed after this long. */
  readonly timeoutMs: number;
}

export interface TestRunResult {
  readonly exitCode: number | null;
  readonly timedOut: boolean;
  readonly results: TestResult[];
  readonly malformedLines: number;
  readonly stderrTail: string;
}

/** Test files under `<targetDir>/<testDir>` matching `*.test.js` / `*.test.mjs`, relative and sorted. */
export async function discoverTestFiles(targetDir: string, testDir: string): Promise<string[]> {
  const entries = await readdir(path.join(targetDir, testDir), { recursive: true, withFileTypes: true });
  return entries
    .filter((e) => e.isFile() && /\.test\.m?js$/.test(e.name))
    .map((e) => path.relative(targetDir, path.join(e.parentPath, e.name)).split(path.sep).join("/"))
    .sort();
}

export function entryModuleSource(targetDir: string, files: readonly string[]): string {
  return files.map((f) => `await import(${JSON.stringify(pathToFileURL(path.join(targetDir, f)).href)});`).join("\n") + "\n";
}

export async function runTestsOnce(options: TestRunOptions): Promise<TestRunResult> {
  const work = await mkdtemp(path.join(os.tmpdir(), "flakehunter-scout-"));
  const entry = path.join(work, "entry.mjs");
  const out = path.join(work, "events.ndjson");
  try {
    await writeFile(entry, entryModuleSource(options.targetDir, options.files), "utf8");
    const args = [
      "--test",
      "--experimental-test-isolation=none",
      `--test-reporter=${pathToFileURL(REPORTER_PATH).href}`,
      `--test-reporter-destination=${out}`,
      entry,
    ];
    const { exitCode, timedOut, stderr } = await new Promise<{ exitCode: number | null; timedOut: boolean; stderr: string }>((resolve, reject) => {
      // NODE_TEST_CONTEXT is set when this code itself runs under `node --test`; inherited, it makes the child
      // talk to a parent test runner instead of using our reporter. The target suite must run as its own top level.
      const env = { ...process.env };
      delete env.NODE_TEST_CONTEXT;
      const child = spawn(process.execPath, args, { cwd: options.targetDir, env, stdio: ["ignore", "ignore", "pipe"], windowsHide: true });
      let stderrBuf = "";
      let timedOut = false;
      child.stderr.setEncoding("utf8");
      child.stderr.on("data", (chunk: string) => {
        stderrBuf = (stderrBuf + chunk).slice(-4000);
      });
      const timer = setTimeout(() => {
        timedOut = true;
        child.kill("SIGKILL");
      }, options.timeoutMs);
      child.on("error", (error) => {
        clearTimeout(timer);
        reject(error);
      });
      child.on("close", (code) => {
        clearTimeout(timer);
        resolve({ exitCode: code, timedOut, stderr: stderrBuf });
      });
    });
    let text = "";
    try {
      text = await readFile(out, "utf8");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
    const parsed = parseReporterOutput(text, options.targetDir);
    return { exitCode, timedOut, results: parsed.results, malformedLines: parsed.malformedLines, stderrTail: stderr.slice(-1000) };
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}
