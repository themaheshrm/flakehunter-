// Git and GitHub operations for fix branches. Each attempt is built in its own git worktree outside the user's
// working copy (which is never checked out or modified), from the base branch, then force-pushed to
// flakehunter/<slug>. GitHub PRs go through the official GitHub CLI (`gh`).
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { rm } from "node:fs/promises";
import path from "node:path";

export interface ExecResult {
  readonly code: number;
  readonly stdout: string;
  readonly stderr: string;
}

export function run(cmd: string, args: readonly string[], cwd: string, timeoutMs = 120_000): Promise<ExecResult> {
  return new Promise((resolve) => {
    execFile(cmd, args, { cwd, timeout: timeoutMs, maxBuffer: 16 * 1024 * 1024, windowsHide: true }, (error, stdout, stderr) => {
      const code = error ? (typeof (error as { code?: unknown }).code === "number" ? ((error as { code: number }).code) : 1) : 0;
      resolve({ code, stdout: String(stdout), stderr: String(stderr) || (error && code !== 0 ? error.message : "") });
    });
  });
}

async function git(cwd: string, ...args: string[]): Promise<string> {
  const r = await run("git", args, cwd);
  if (r.code !== 0) throw new Error(`git ${args.join(" ")} failed: ${r.stderr.trim() || r.stdout.trim()}`);
  return r.stdout.trim();
}

/** Lowercase slug for branch and file names: `test/pricing.test.js > book costs` -> `pricing-book-costs`. */
export function slugForTest(testId: string): string {
  const [file = "", ...rest] = testId.split(" > ");
  const base = path.posix.basename(file).replace(/\.test\.m?js$/, "");
  return [base, ...rest].join("-").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60);
}

export interface Worktree {
  readonly dir: string;
  readonly branch: string;
  readonly baseSha: string;
}

/** A fresh worktree on `branch`, reset to `baseRef` (fetched from origin first). */
/** Worktrees (path, branch) as `git worktree list --porcelain` reports them. */
export function parseWorktreeList(porcelain: string): { path: string; branch?: string }[] {
  const out: { path: string; branch?: string }[] = [];
  for (const block of porcelain.split(/\r?\n\r?\n/)) {
    const p = /^worktree (.+)$/m.exec(block)?.[1];
    if (!p) continue;
    const b = /^branch refs\/heads\/(.+)$/m.exec(block)?.[1];
    out.push(b ? { path: p.trim(), branch: b.trim() } : { path: p.trim() });
  }
  return out;
}

const samePath = (a: string, b: string) => path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase();
const isInside = (child: string, parent: string) => {
  const rel = path.relative(path.resolve(parent).toLowerCase(), path.resolve(child).toLowerCase());
  return rel !== "" && !rel.startsWith("..") && !path.isAbsolute(rel);
};

/**
 * A fresh worktree on `branch`, reset to `baseRef` (fetched from origin first). A stale FlakeHunter worktree that still
 * has `branch` checked out (left by a killed or failed earlier shift) is removed first, but only when it lives under
 * `ownedRoot`; a worktree anywhere else is never touched, and the call fails instead.
 */
export async function freshWorktree(repoRoot: string, dir: string, branch: string, baseRef: string, ownedRoot: string = path.dirname(path.dirname(dir))): Promise<Worktree> {
  await run("git", ["fetch", "--quiet", "origin"], repoRoot, 120_000);
  await run("git", ["worktree", "prune"], repoRoot);
  for (const wt of parseWorktreeList(await git(repoRoot, "worktree", "list", "--porcelain"))) {
    if (wt.branch !== branch || samePath(wt.path, dir)) continue;
    if (!isInside(wt.path, ownedRoot)) throw new Error(`branch ${branch} is checked out in ${wt.path}, which FlakeHunter does not own; remove that worktree first`);
    await removeWorktree(repoRoot, wt.path);
  }
  if (existsSync(dir)) {
    await run("git", ["worktree", "remove", "--force", dir], repoRoot);
    await rm(dir, { recursive: true, force: true });
  }
  await git(repoRoot, "worktree", "prune");
  await git(repoRoot, "worktree", "add", "--force", "-B", branch, dir, baseRef);
  return { dir, branch, baseSha: await git(dir, "rev-parse", "HEAD") };
}

export async function commitAll(dir: string, message: string): Promise<{ sha: string; diff: string }> {
  await git(dir, "add", "-A");
  await git(dir, "-c", "user.name=FlakeHunter", "-c", "user.email=flakehunter@users.noreply.github.com", "commit", "--quiet", "-m", message);
  return { sha: await git(dir, "rev-parse", "HEAD"), diff: await git(dir, "show", "--format=", "--patch", "HEAD") };
}

export async function forcePush(dir: string, branch: string): Promise<ExecResult> {
  return run("git", ["push", "--force", "--quiet", "origin", `HEAD:refs/heads/${branch}`], dir, 180_000);
}

/**
 * Removes a worktree. On Windows a folder can stay locked for a moment after a test process exits (EBUSY), so the
 * delete is retried; a folder that still cannot be deleted is left behind (git forgets it on the next prune) rather
 * than failing the shift.
 */
export async function removeWorktree(repoRoot: string, dir: string): Promise<void> {
  await run("git", ["worktree", "remove", "--force", dir], repoRoot);
  try {
    await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 });
  } catch {
    // Left for a later cleanup; it is outside the repo and holds only a checkout.
  }
  await run("git", ["worktree", "prune"], repoRoot);
}

// ---------------------------------------------------------------- GitHub CLI

export function ghPath(): string {
  if (process.env.GH_PATH) return process.env.GH_PATH;
  const win = "C:\\Program Files\\GitHub CLI\\gh.exe";
  return process.platform === "win32" && existsSync(win) ? win : "gh";
}

export interface PullRequest {
  readonly number: number;
  readonly url: string;
  readonly state: string;
  readonly isDraft: boolean;
}

async function gh(cwd: string, args: string[]): Promise<ExecResult> {
  return run(ghPath(), args, cwd, 120_000);
}

/** The open PR from `branch`, if any. Throws when gh is not usable (missing or not logged in). */
export async function findOpenPr(cwd: string, branch: string): Promise<PullRequest | undefined> {
  const r = await gh(cwd, ["pr", "list", "--head", branch, "--state", "open", "--json", "number,url,state,isDraft"]);
  if (r.code !== 0) throw new Error(`gh pr list failed: ${r.stderr.trim()}`);
  const list = JSON.parse(r.stdout || "[]") as PullRequest[];
  return list[0];
}

export async function createDraftPr(cwd: string, input: { branch: string; base: string; title: string; body: string }): Promise<PullRequest> {
  const existing = await findOpenPr(cwd, input.branch);
  if (existing) return existing;
  const r = await gh(cwd, ["pr", "create", "--draft", "--base", input.base, "--head", input.branch, "--title", input.title, "--body", input.body]);
  if (r.code !== 0) throw new Error(`gh pr create failed: ${r.stderr.trim()}`);
  const pr = await findOpenPr(cwd, input.branch);
  if (!pr) throw new Error("gh pr create reported success but the PR was not found");
  return pr;
}

export async function markReady(cwd: string, pr: number): Promise<ExecResult> {
  return gh(cwd, ["pr", "ready", String(pr)]);
}

export async function closePr(cwd: string, pr: number, comment: string): Promise<ExecResult> {
  return gh(cwd, ["pr", "close", String(pr), "--comment", comment]);
}

export async function commentPr(cwd: string, pr: number, body: string): Promise<ExecResult> {
  return gh(cwd, ["pr", "comment", String(pr), "--body", body]);
}
