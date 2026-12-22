// The Fixer's output contract and the deterministic checks every patch must pass before it is applied.
// Pure; tested in test/fixer-guard.test.ts.
import path from "node:path";

export interface FixProposal {
  readonly decision: "patch" | "quarantine";
  readonly confidence: number;
  readonly reason: string;
  readonly summary: string;
  /** Whole new contents of each changed file, path relative to the target repo root. */
  readonly changes: readonly { readonly path: string; readonly content: string }[];
}

export const FIX_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["decision", "confidence", "reason", "summary", "changes"],
  properties: {
    decision: { type: "string", enum: ["patch", "quarantine"] },
    confidence: { type: "number", minimum: 0, maximum: 1 },
    reason: { type: "string", minLength: 5, maxLength: 1500 },
    summary: { type: "string", minLength: 5, maxLength: 300 },
    changes: {
      type: "array",
      maxItems: 3,
      items: {
        type: "object",
        additionalProperties: false,
        required: ["path", "content"],
        properties: { path: { type: "string", minLength: 1, maxLength: 200 }, content: { type: "string", maxLength: 20000 } },
      },
    },
  },
} as const;

/** Count of lines that differ between two texts (a cheap LCS-free bound: lines removed + lines added, by multiset). */
export function changedLineCount(before: string, after: string): number {
  const count = (s: string) => {
    const m = new Map<string, number>();
    for (const l of s.split(/\r?\n/)) m.set(l, (m.get(l) ?? 0) + 1);
    return m;
  };
  const a = count(before);
  const b = count(after);
  let changed = 0;
  for (const [l, n] of a) changed += Math.max(0, n - (b.get(l) ?? 0));
  for (const [l, n] of b) changed += Math.max(0, n - (a.get(l) ?? 0));
  return changed;
}

const SKIP_MARKERS = [/\.skip\s*\(/g, /\.only\s*\(/g, /\.todo\s*\(/g, /\bskip\s*:/g, /\btodo\s*:/g, /\bonly\s*:/g];
const markerCount = (s: string) => SKIP_MARKERS.reduce((n, re) => n + (s.match(re)?.length ?? 0), 0);

export interface GuardInput {
  readonly proposal: FixProposal;
  /** Current contents of the files the proposal changes, by normalized relative path; undefined when the file does not exist. */
  readonly currentFiles: ReadonlyMap<string, string | undefined>;
  /** Target test: its file (relative) and the test's own name (last segment of the test id). */
  readonly targetFile: string;
  readonly targetTestName: string;
  readonly maxChangedLines?: number;
}

export function normalizeRelPath(p: string): string | undefined {
  const norm = path.posix.normalize(p.replaceAll("\\", "/").replace(/^\.\//, ""));
  if (norm.startsWith("../") || norm === ".." || path.posix.isAbsolute(norm) || /^[a-zA-Z]:/.test(norm)) return undefined;
  return norm;
}

/** Problems that make a patch unacceptable; empty when it may be applied. */
export function guardPatch(input: GuardInput): string[] {
  const { proposal, currentFiles, targetFile, targetTestName } = input;
  const maxChanged = input.maxChangedLines ?? 60;
  const problems: string[] = [];
  if (proposal.decision !== "patch") return problems;
  if (proposal.changes.length === 0) return ["decision is 'patch' but no files are changed"];
  let total = 0;
  const seen = new Set<string>();
  for (const change of proposal.changes) {
    const rel = normalizeRelPath(change.path);
    if (!rel) {
      problems.push(`${change.path}: path must be relative and inside the target repo`);
      continue;
    }
    if (seen.has(rel)) problems.push(`${rel}: changed twice`);
    seen.add(rel);
    if (!/^(src|test)\/.+\.(m?js)$/.test(rel)) problems.push(`${rel}: only existing .js/.mjs files under src/ or test/ may change`);
    const before = currentFiles.get(rel);
    if (before === undefined) {
      problems.push(`${rel}: file does not exist; new files are not allowed`);
      continue;
    }
    if (before === change.content) problems.push(`${rel}: content is unchanged`);
    if (markerCount(change.content) > markerCount(before)) problems.push(`${rel}: adds skip/only/todo; disabling tests is not a fix (use quarantine instead)`);
    total += changedLineCount(before, change.content);
  }
  const targetChange = proposal.changes.find((c) => normalizeRelPath(c.path) === targetFile);
  if (targetChange && !targetChange.content.includes(targetTestName)) {
    problems.push(`${targetFile}: the target test "${targetTestName}" must still exist`);
  }
  if (total > maxChanged) problems.push(`patch changes ${total} lines; a minimal fix changes at most ${maxChanged}`);
  return problems;
}
