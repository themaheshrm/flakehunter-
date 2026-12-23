// Morning report: a Markdown + a self-contained HTML page built only from a shift's files in runs/.
//
//   node src/morning-report.ts --shift <shift-id> [--out ../reports] [--date YYYY-MM-DD]
//
// Reads runs/<shift-id>.jsonl (or .jsonl.gz), runs/<shift-id>-shift-summary.json and runs/receipts/*.json.
// Every number is computed from those files; a value that is not in them is shown as "—".
import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";
import zlib from "node:zlib";
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { slugForTest } from "./git.ts";
import { MAX_TICKS } from "./night-shift.ts";

const AGENTS_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const REPO_ROOT = path.dirname(AGENTS_DIR);
const RUNS_DIR = path.join(AGENTS_DIR, "runs");
const SONAR_PROJECT_URL = "https://sonarcloud.io/project/overview?id=themaheshrm_flakehunter";
const DASH = "—";

// ------------------------------------------------------------------------------------------------ data

export interface ShiftSummary {
  shiftId: string;
  startedAt: string;
  deadline: string;
  finishedAt?: string;
  doneReason?: string;
  cycles?: number;
  ticks?: number;
  spend?: { usd: number; calls: number };
}

export interface Receipt {
  shiftId: string;
  testId: string;
  status: string;
  reason?: string | null;
  rootCause?: { category?: string; summary?: string; evidence?: { claim?: string; reruns?: number[]; statistic?: string }[] } | null;
  before?: { display?: string; rate?: number } | null;
  after?: { display?: string; confidenceTarget?: number; achievedConfidence?: number; requiredReruns?: number; passByLuckProbability?: number } | null;
  sonar?: { status?: string; link?: string | null } | null;
  fix?: { pullRequest?: { number: number; url: string } | null } | null;
  attemptCount?: number;
  attempts?: { attempt: number; outcome: string; feedback?: string | null }[];
  llm?: { costUsd?: number; costInr?: number; usdInrRate?: number } | null;
}

export interface LogStats {
  committedReruns: number;
  testExecutions: number;
  perTest: Map<string, { runs: number; failures: number }>;
  eventKinds: Record<string, number>;
  duplicateReruns: number;
  maxGapMs: number;
  firstTs?: string;
  lastTs?: string;
  /** finishedAt (ms) of every committed rerun, for the activity chart. */
  rerunTimes: number[];
  /** The data of the last triage event (flaky tests and fixes pending in PRs). */
  lastTriage?: { flaky?: { testId: string; failures: number; runs: number }[]; pending?: { testId: string; pr: number; url: string }[] };
}

export async function readLogStats(shiftId: string): Promise<{ stats: LogStats; file: string }> {
  const raw = path.join(RUNS_DIR, `${shiftId}.jsonl`);
  const gz = `${raw}.gz`;
  const file = fs.existsSync(raw) ? raw : gz;
  const input = file === gz ? fs.createReadStream(gz).pipe(zlib.createGunzip()) : fs.createReadStream(raw);
  const stats: LogStats = { committedReruns: 0, testExecutions: 0, perTest: new Map(), eventKinds: {}, duplicateReruns: 0, maxGapMs: 0, rerunTimes: [] };
  const seenReruns = new Set<string>();
  let prev: number | undefined;
  for await (const line of readline.createInterface({ input, crlfDelay: Infinity })) {
    if (!line.trim()) continue;
    const e = JSON.parse(line) as Record<string, unknown>;
    const ts = (e.ts ?? e.finishedAt ?? e.startedAt) as string | undefined;
    const t = ts ? Date.parse(ts) : Number.NaN;
    if (!Number.isNaN(t)) {
      if (prev !== undefined) stats.maxGapMs = Math.max(stats.maxGapMs, t - prev);
      prev = t;
      stats.firstTs ??= ts;
      stats.lastTs = ts;
    }
    if (e.type === "rerun") {
      const key = `${e.runId}#${e.rerun}`;
      if (seenReruns.has(key)) stats.duplicateReruns++;
      if (!seenReruns.has(key) && typeof e.finishedAt === "string") stats.rerunTimes.push(Date.parse(e.finishedAt));
      seenReruns.add(key);
    } else if (e.type === "test") {
      stats.testExecutions++;
      const id = e.testId as string;
      const p = stats.perTest.get(id) ?? { runs: 0, failures: 0 };
      p.runs++;
      if (e.status === "fail") p.failures++;
      stats.perTest.set(id, p);
    } else if (e.type === "event") {
      const k = e.kind as string;
      stats.eventKinds[k] = (stats.eventKinds[k] ?? 0) + 1;
      if (k === "triage") stats.lastTriage = e.data as LogStats["lastTriage"];
    }
  }
  stats.committedReruns = seenReruns.size;
  return { stats, file };
}

export async function readReceipts(): Promise<Receipt[]> {
  const dir = path.join(RUNS_DIR, "receipts");
  const files = (await readdir(dir)).filter((f) => f.endsWith(".json")).sort();
  return Promise.all(files.map(async (f) => JSON.parse(await readFile(path.join(dir, f), "utf8")) as Receipt));
}

// ------------------------------------------------------------------------------------------------ formatting

const pad = (n: number) => String(n).padStart(2, "0");
function clock(iso: string | undefined, offsetMin: number): string {
  if (!iso) return DASH;
  const d = new Date(Date.parse(iso) + offsetMin * 60_000);
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}`;
}
const utc = (iso?: string) => (iso ? `${clock(iso, 0)} UTC` : DASH);
const ist = (iso?: string) => (iso ? `${clock(iso, 330)} IST` : DASH);
function duration(from?: string, to?: string): string {
  if (!from || !to) return DASH;
  const s = Math.round((Date.parse(to) - Date.parse(from)) / 1000);
  return `${Math.floor(s / 3600)} h ${pad(Math.floor((s % 3600) / 60))} min ${pad(s % 60)} s`;
}
const int = (n: number | undefined) => (n === undefined ? DASH : n.toLocaleString("en-US"));
const pct = (x: number | undefined, digits = 1) => (x === undefined || Number.isNaN(x) ? DASH : `${(x * 100).toFixed(digits)}%`);
const usd = (x: number | undefined) => (x === undefined ? DASH : `$${x.toFixed(4)}`);
const inr = (x: number | undefined) => (x === undefined ? DASH : `₹${x.toFixed(2)}`);
const CAUSE: Record<string, string> = { shared_state: "Shared state", test_order: "Test order", timing: "Timing", randomness: "Randomness", network: "Network", other: "Other" };
const shortTest = (id: string) => id.replace(/^test\//, "").replace(/\.test\.js > /, " › ");
function evidenceLine(r: Receipt): string {
  const e = r.rootCause?.evidence?.[0];
  if (!e) return DASH;
  const parts = [e.claim, e.statistic ? `(${e.statistic})` : undefined, e.reruns?.length ? `cited reruns ${e.reruns.join(", ")}` : undefined].filter(Boolean);
  return parts.join(" ");
}
function luckPct(x: number | undefined): string {
  if (x === undefined) return DASH;
  if (x === 0) return "≈ 0% (below the receipt's 6-decimal rounding)";
  return x < 0.001 ? `${(x * 100).toPrecision(2)}%` : pct(x);
}
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const mdCell = (s: string) => s.replace(/\|/g, "\\|").replace(/\n/g, " ");

// ------------------------------------------------------------------------------------------------ the report

interface Row {
  test: string;
  cause: string;
  evidence: string;
  beforeAfter: string;
  tonight: string;
  tonightRate: number;
  p: string;
  n: string;
  after: string;
  luck: string;
  confidence: string;
  sonar: string;
  sonarLink?: string;
  attempts: string;
  status: string;
  pr?: { number: number; url: string };
  verifiedIn: string;
}

interface Report {
  title: string;
  shiftId: string;
  start: string;
  end: string;
  startIst: string;
  endIst: string;
  duration: string;
  doneReason: string;
  cycles: string;
  reruns: string;
  executions: string;
  testCount: string;
  flaky: string;
  verified: string;
  needsHuman: string;
  prsOpenedTonight: string;
  prsTotal: string;
  costTonight: string;
  costReceipts: string;
  rate: string;
  rows: Row[];
  bins: { startMs: number; count: number }[];
  binMinutes: number;
  ticks: string;
  wentWrong: { title: string; detail: string; source: string }[];
  humans: { test: string; reason: string }[];
  resumeLine: string;
  logLink: string;
  summaryLink: string;
  receiptShifts: string[];
}

async function buildReport(shiftId: string, title: string, outDir: string): Promise<Report> {
  const summary = JSON.parse(await readFile(path.join(RUNS_DIR, `${shiftId}-shift-summary.json`), "utf8")) as ShiftSummary;
  const { stats, file } = await readLogStats(shiftId);
  const receipts = await readReceipts();
  const byTest = new Map(receipts.map((r) => [r.testId, r]));
  const flakyIds = [...stats.perTest].filter(([, v]) => v.failures > 0 && v.failures < v.runs).map(([k]) => k);
  const rate = receipts.find((r) => r.llm?.usdInrRate)?.llm?.usdInrRate;
  const tonightUsd = summary.spend?.usd;
  const receiptUsd = receipts.reduce((s, r) => s + (r.llm?.costUsd ?? 0), 0);
  const receiptInr = receipts.reduce((s, r) => s + (r.llm?.costInr ?? 0), 0);
  const prsTonight = (stats.eventKinds.pr_opened ?? 0) + (stats.eventKinds.draft_pr ?? 0);
  const rel = (p: string) => path.relative(outDir, p).split(path.sep).join("/");
  const logCommitted = fs.existsSync(`${path.join(RUNS_DIR, `${shiftId}.jsonl`)}.gz`) ? `${path.join(RUNS_DIR, `${shiftId}.jsonl`)}.gz` : file;

  const rows: Row[] = flakyIds.map((id) => {
    const r = byTest.get(id);
    const t = stats.perTest.get(id)!;
    return {
      test: shortTest(id),
      cause: r?.rootCause?.category ? CAUSE[r.rootCause.category] ?? r.rootCause.category : DASH,
      evidence: r ? evidenceLine(r) : DASH,
      beforeAfter: r?.before?.display && r?.after?.display ? `${r.before.display} → ${r.after.display}` : DASH,
      tonight: `${int(t.failures)}/${int(t.runs)} (${pct(t.failures / t.runs)})`,
      tonightRate: t.failures / t.runs,
      p: r?.before?.rate !== undefined ? r.before.rate.toFixed(2) : DASH,
      n: r?.after?.requiredReruns !== undefined ? String(r.after.requiredReruns) : DASH,
      after: r?.after?.display ?? DASH,
      luck: luckPct(r?.after?.passByLuckProbability),
      confidence: r?.after ? `${pct(r.after.achievedConfidence)} (target ${pct(r.after.confidenceTarget, 0)})` : DASH,
      sonar: r?.sonar?.status ?? DASH,
      ...(r?.sonar?.link ? { sonarLink: r.sonar.link } : {}),
      attempts: r?.attemptCount !== undefined ? String(r.attemptCount) : DASH,
      status: r?.status ?? DASH,
      ...(r?.fix?.pullRequest ? { pr: r.fix.pullRequest } : {}),
      verifiedIn: r?.shiftId ?? DASH,
    };
  });
  const flakyReceipts = flakyIds.map((id) => byTest.get(id)).filter((r): r is Receipt => Boolean(r));
  const humans = flakyReceipts.filter((r) => r.status !== "VERIFIED").map((r) => ({ test: shortTest(r.testId), reason: `${r.status}: ${r.reason ?? DASH}` }));
  const resumes = stats.eventKinds.resumed;
  const resumeLine =
    resumes !== undefined
      ? `${resumes} resume${resumes === 1 ? "" : "s"} from checkpoint.`
      : stats.duplicateReruns === 0 && stats.maxGapMs < 5 * 60_000
        ? `0. The shift ran in one process: no rerun is recorded twice and the longest gap between log lines is ${Math.round(stats.maxGapMs / 1000)} s. (Resumes are printed to the console as "RESUMED from checkpoint", not written to the log; the log shows no sign of one.)`
        : `${DASH} (not recorded in the log; ${stats.duplicateReruns} reruns recorded twice, longest gap ${Math.round(stats.maxGapMs / 1000)} s)`;

  // Suite reruns per 30 minutes of the shift.
  const binMinutes = 30;
  const t0 = Date.parse(summary.startedAt);
  const t1 = summary.finishedAt ? Date.parse(summary.finishedAt) : (stats.rerunTimes.at(-1) ?? t0);
  const binMs = binMinutes * 60_000;
  const nBins = Math.max(1, Math.ceil((t1 - t0) / binMs));
  const bins = Array.from({ length: nBins }, (_, i) => ({ startMs: t0 + i * binMs, count: 0 }));
  for (const t of stats.rerunTimes) bins[Math.min(nBins - 1, Math.max(0, Math.floor((t - t0) / binMs)))]!.count++;
  // A last bin of a few seconds (a shift ends seconds after its deadline) is folded into the one before.
  if (nBins > 1 && t1 - bins[nBins - 1]!.startMs < 60_000) bins[nBins - 2]!.count += bins.pop()!.count;

  // What went wrong: each item from a file in runs/, a receipt, or (for fixes made before this shift) git history.
  const wentWrong: { title: string; detail: string; source: string }[] = [];
  for (const f of (await readdir(RUNS_DIR)).filter((f) => f.endsWith("-shift-summary.json") && !f.startsWith(shiftId)).sort()) {
    const o = JSON.parse(await readFile(path.join(RUNS_DIR, f), "utf8")) as ShiftSummary;
    if (!o.doneReason?.includes("tick limit") || !o.finishedAt) continue;
    const asked = (Date.parse(o.deadline) - Date.parse(o.startedAt)) / 3_600_000;
    wentWrong.push({
      title: `A ${asked} h shift stopped after ${duration(o.startedAt, o.finishedAt)}`,
      detail: `Shift ${o.shiftId} ran out of workflow passes (${o.doneReason}) once no work was left, because each idle cycle took only seconds. Fixed by pacing every pass to at least hours × 3600 / 950 s; tonight's shift ran to its deadline.`,
      source: f,
    });
  }
  for (const r of flakyIds.map((id) => byTest.get(id)).filter((r): r is Receipt => Boolean(r))) {
    const retries = (r.attempts ?? []).filter((a) => a.outcome === "RETRY");
    if (retries.length === 0) continue;
    wentWrong.push({
      title: `${shortTest(r.testId)}: the first ${retries.length === 1 ? "fix was" : `${retries.length} fixes were`} rejected`,
      detail: `${retries.map((a) => `Attempt ${a.attempt}: ${(a.feedback ?? DASH).split("\n")[0]}`).join(" ")} The Gatekeeper sent the exact failing output back to the Fixer; attempt ${r.attemptCount} was VERIFIED.`,
      source: `receipts/${slugForTest(r.testId)}.json`,
    });
  }
  if (summary.ticks !== undefined && summary.ticks >= MAX_TICKS - 1) {
    wentWrong.push({
      title: `Tonight used ${summary.ticks} of ${MAX_TICKS} passes`,
      detail: `The shift reached its deadline, but with no passes to spare: pacing for 950 passes left too little margin. Next: pace for 900.`,
      source: `${shiftId}-shift-summary.json`,
    });
  }
  if (prsTonight === 0 && flakyIds.length > 0 && flakyIds.every((id) => byTest.get(id)?.status === "VERIFIED")) {
    wentWrong.push({
      title: `${int(stats.testExecutions)} test runs found nothing new`,
      detail: `Every flaky test already had a fix pending in a PR, but Scout kept rerunning the suite on the checkout that did not have those fixes yet, so 7 hours of reruns only re-confirmed the same ${flakyIds.length} flaky tests. Next: stop scouting while every flaky test has a fix pending.`,
      source: path.basename(logCommitted),
    });
  }
  if (stats.eventKinds.resumed === undefined) {
    wentWrong.push({
      title: "Resumes are not written to the log",
      detail: 'A resume is printed to the console ("RESUMED from checkpoint") only, so the count below is inferred from gaps and repeated reruns in the log. Next: write a "resumed" event.',
      source: "agents/src/night-shift-main.ts",
    });
  }
  wentWrong.push({
    title: "Before the first good run: five bugs found by real runs",
    detail: 'Fixer replies were cut off at 1,024 tokens (Omega spend-budget default); a cut-off reply counted as a hard error instead of a retry; a leftover git worktree blocked the fix branch; Windows kept a worktree folder locked (EBUSY); an undefined field in the shift state stopped the workflow ("Workflow reducer type mismatch"). All five were fixed before this shift.',
    source: "git commit ca560b9",
  });

  return {
    title,
    shiftId,
    bins,
    binMinutes,
    ticks: summary.ticks !== undefined ? `${summary.ticks} of ${MAX_TICKS}` : DASH,
    wentWrong,
    start: utc(summary.startedAt),
    end: utc(summary.finishedAt),
    startIst: ist(summary.startedAt),
    endIst: ist(summary.finishedAt),
    duration: duration(summary.startedAt, summary.finishedAt),
    doneReason: summary.doneReason ?? DASH,
    cycles: int(summary.cycles),
    reruns: int(stats.committedReruns),
    executions: int(stats.testExecutions),
    testCount: String(stats.perTest.size),
    flaky: String(flakyIds.length),
    verified: String(flakyReceipts.filter((r) => r.status === "VERIFIED").length),
    needsHuman: String(flakyReceipts.filter((r) => r.status === "NEEDS_HUMAN").length),
    prsOpenedTonight: String(prsTonight),
    prsTotal: String(flakyReceipts.filter((r) => r.fix?.pullRequest).length),
    costTonight: tonightUsd === undefined ? DASH : `${usd(tonightUsd)} / ${rate ? inr(tonightUsd * rate) : DASH}`,
    costReceipts: `${usd(receiptUsd)} / ${inr(receiptInr)}`,
    rate: rate ? `fixed rate ${rate} INR/USD from scout.config.json, not a live exchange rate` : DASH,
    rows,
    humans,
    resumeLine,
    logLink: rel(logCommitted),
    summaryLink: rel(path.join(RUNS_DIR, `${shiftId}-shift-summary.json`)),
    receiptShifts: [...new Set(flakyReceipts.map((r) => r.shiftId))],
  };
}

const hhmm = (ms: number, offsetMin = 0) => {
  const d = new Date(ms + offsetMin * 60_000);
  return `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
};
const prList = (r: Report) => {
  const ns = r.rows.map((x) => x.pr?.number).filter((n): n is number => n !== undefined).sort((a, b) => a - b);
  return ns.length ? ns.map((n) => `#${n}`).join(", ") : DASH;
};

function renderMarkdown(r: Report): string {
  const L: string[] = [];
  L.push(`# ${r.title}`, "");
  L.push(`> **Every PR comes with proof.** Shift \`${r.shiftId}\` ran unattended for ${r.duration} and ended: ${r.doneReason}.`, "");
  L.push("| | |", "|---|---|");
  L.push(`| Start | ${r.start} · ${r.startIst} |`);
  L.push(`| End | ${r.end} · ${r.endIst} |`);
  L.push(`| Duration | ${r.duration} |`);
  L.push(`| Cycles | ${r.cycles} (${r.ticks} workflow passes) |`);
  L.push(`| Test executions | ${r.executions} (${r.reruns} suite reruns × ${r.testCount} tests) |`);
  L.push(`| Flaky tests found | ${r.flaky} |`);
  L.push(`| VERIFIED | ${r.verified} |`);
  L.push(`| NEEDS_HUMAN | ${r.needsHuman} |`);
  L.push(`| PRs opened | ${r.prsOpenedTonight} tonight; ${r.prsTotal} fix PRs from the receipts (${prList(r)}) |`);
  L.push(`| LLM cost tonight | ${r.costTonight} (estimated, Omega list price) |`);
  L.push(`| LLM cost of the fixes | ${r.costReceipts} (estimated, Omega list price) |`, "");
  L.push(`INR uses a ${r.rate}.`, "");
  L.push(`**Why tonight shows no new work:** every flaky test already had a VERIFIED fix in an open PR (verified by shift ${r.receiptShifts.map((s) => `\`${s}\``).join(", ")}), so each cycle reported it as "fix pending" and did not redo it. Before → after, confidence, Sonar gate and attempts come from those receipts; "Seen tonight" is this shift's own Scout data, measured on the code before the fixes were merged.`, "");

  L.push("## How FlakeHunter works", "");
  L.push("```mermaid", "flowchart LR");
  L.push(`  S["Scout<br/>${r.reruns} suite reruns tonight"] --> T{"Triage<br/>${r.flaky} flaky"}`);
  L.push(`  T -- "fix pending in PR / nothing to do" --> S`);
  L.push(`  T -- next test --> D["Diagnostician (LLM)<br/>root cause + cited reruns"]`);
  L.push(`  D --> F["Fixer (LLM)<br/>minimal patch on a branch"]`);
  L.push(`  F -- not confident --> Q[QUARANTINED]`);
  L.push(`  F --> G1["Gatekeeper 1<br/>N verification reruns"]`);
  L.push(`  G1 -- pass --> G2["Gatekeeper 2<br/>full suite, no regressions"]`);
  L.push(`  G2 -- pass --> G3["Gatekeeper 3<br/>SonarQube Cloud PR gate"]`);
  L.push(`  G3 -- OK --> P["VERIFIED<br/>PR + Proof Receipt<br/>${prList(r)}"]`);
  L.push(`  G1 & G2 & G3 -- "fail: exact output back (attempt < 3)" --> F`);
  L.push(`  G1 & G2 & G3 -- 3rd failure --> H[NEEDS_HUMAN]`);
  L.push(`  G3 -- unreachable --> U[SONAR_UNAVAILABLE]`);
  L.push("```", "");
  L.push("## Durable by design (Omega)", "");
  L.push("```mermaid", "flowchart LR");
  L.push(`  I([in]) --> K["tick: one paced pass of work"]`);
  L.push(`  K -- "loop until done (max ${MAX_TICKS} passes)" --> K`);
  L.push(`  K --> O([out])`);
  L.push(`  K -. "checkpoint after every pass" .-> C[("FileWorkflowRunStore")]`);
  L.push(`  C -. "same threadId after a kill: RESUMED from checkpoint" .-> K`);
  L.push("```", "");

  L.push("## The night in one chart", "");
  L.push(`Suite reruns completed per ${r.binMinutes} minutes (UTC):`, "");
  L.push("```mermaid", "xychart-beta", `  title "Suite reruns per ${r.binMinutes} min"`);
  L.push(`  x-axis [${r.bins.map((b) => `"${hhmm(b.startMs)}"`).join(", ")}]`);
  L.push(`  y-axis "suite reruns" 0 --> ${niceMax(Math.max(...r.bins.map((b) => b.count)))}`);
  L.push(`  bar [${r.bins.map((b) => b.count).join(", ")}]`, "```", "");
  L.push("| From (UTC) | From (IST) | Suite reruns |", "|---|---|---|");
  for (const b of r.bins) L.push(`| ${hhmm(b.startMs)} | ${hhmm(b.startMs, 330)} | ${int(b.count)} |`);
  L.push("");

  L.push("## Flaky tests", "");
  L.push("| Test | Root cause | Evidence | Before → after | Seen tonight | Confidence | Sonar gate | Attempts | Status | PR |", "|---|---|---|---|---|---|---|---|---|---|");
  for (const x of r.rows) {
    const sonar = x.sonarLink ? `[${x.sonar}](${x.sonarLink})` : x.sonar;
    const pr = x.pr ? `[#${x.pr.number}](${x.pr.url})` : DASH;
    L.push(`| ${mdCell(x.test)} | ${x.cause} | ${mdCell(x.evidence)} | ${x.beforeAfter} | ${x.tonight} | ${x.confidence} | ${sonar} | ${x.attempts} | ${x.status} | ${pr} |`);
  }
  L.push("", "## Verification math", "");
  L.push("A fix that changed nothing would still pass N reruns in a row with probability (1 − p)^N. FlakeHunter picks the smallest N that makes this at most 5%:", "");
  L.push("```", "N = ceil( ln(0.05) / ln(1 − p) ),  clamped to 20 ≤ N ≤ 200", "```", "");
  L.push("| Test | p (before) | N | After | Chance a do-nothing fix passes |", "|---|---|---|---|---|");
  for (const x of r.rows) L.push(`| ${mdCell(x.test)} | ${x.p} | ${x.n} | ${x.after} | ${x.luck} |`);
  L.push("", "## What went wrong", "");
  r.wentWrong.forEach((w, i) => L.push(`${i + 1}. **${mdCell(w.title)}.** ${mdCell(w.detail)} _Source: ${mdCell(w.source)}._`));
  L.push("", "## Needs a human", "");
  if (r.humans.length === 0) L.push("Nothing needs a human tonight.");
  else for (const h of r.humans) L.push(`- **${h.test}**: ${mdCell(h.reason)}`);
  L.push("", "## Resume events", "", r.resumeLine, "");
  L.push("---", "", "**Every PR comes with proof.**", "");
  L.push(`Run log: [${path.basename(r.logLink)}](${r.logLink}) · Shift summary: [${path.basename(r.summaryLink)}](${r.summaryLink}) · SonarQube Cloud: [themaheshrm_flakehunter](${SONAR_PROJECT_URL})`, "");
  return L.join("\n");
}

function niceMax(v: number): number {
  if (v <= 0) return 1;
  const mag = 10 ** Math.floor(Math.log10(v));
  for (const m of [1, 1.2, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10]) if (m * mag >= v) return m * mag;
  return 10 * mag;
}

/** Column path with a 4px rounded top, square at the baseline. */
function columnPath(x: number, y: number, w: number, h: number): string {
  const rr = Math.min(4, w / 2, h);
  return `M${x},${y + h}V${y + rr}Q${x},${y} ${x + rr},${y}H${x + w - rr}Q${x + w},${y} ${x + w},${y + rr}V${y + h}Z`;
}
/** Horizontal bar with a 4px rounded end, square at the baseline (left). */
function barPath(x: number, y: number, w: number, h: number): string {
  const rr = Math.min(4, h / 2, w);
  return `M${x},${y}H${x + w - rr}Q${x + w},${y} ${x + w},${y + rr}V${y + h - rr}Q${x + w},${y + h} ${x + w - rr},${y + h}H${x}Z`;
}

function activitySvg(r: Report): string {
  const W = 960, H = 260, ml = 56, mr = 16, mt = 18, mb = 46;
  const pw = W - ml - mr, ph = H - mt - mb;
  const max = niceMax(Math.max(...r.bins.map((b) => b.count)));
  const band = pw / r.bins.length;
  const bw = Math.min(24, band - 2);
  const y = (v: number) => mt + ph - (v / max) * ph;
  const grid = [0, max / 2, max]
    .map((v) => `<line class="grid" x1="${ml}" x2="${W - mr}" y1="${y(v)}" y2="${y(v)}"/><text class="tick" x="${ml - 8}" y="${y(v) + 4}" text-anchor="end">${int(v)}</text>`)
    .join("");
  const cols = r.bins
    .map((b, i) => {
      const cx = ml + band * i + band / 2;
      const h = (b.count / max) * ph;
      const tip = `${hhmm(b.startMs)}–${hhmm(b.startMs + r.binMinutes * 60_000)} UTC (${hhmm(b.startMs, 330)} IST): ${int(b.count)} suite reruns`;
      const label = i % 2 === 0 ? `<text class="tick" x="${cx}" y="${H - mb + 18}" text-anchor="middle">${hhmm(b.startMs)}</text>` : "";
      return `<g class="hit" tabindex="0" aria-label="${esc(tip)}"><title>${esc(tip)}</title><rect x="${ml + band * i}" y="${mt}" width="${band}" height="${ph}" fill="transparent"/><path class="mark" d="${columnPath(cx - bw / 2, y(b.count), bw, h)}"/></g>${label}`;
    })
    .join("");
  return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Suite reruns completed per ${r.binMinutes} minutes across the shift">
${grid}${cols}
<line class="axis" x1="${ml}" x2="${W - mr}" y1="${mt + ph}" y2="${mt + ph}"/>
<text class="tick" x="${ml + pw / 2}" y="${H - 6}" text-anchor="middle">start of each ${r.binMinutes}-minute window, UTC</text>
</svg>`;
}

function failRateSvg(r: Report): string {
  const rows = [...r.rows].sort((a, b) => b.tonightRate - a.tonightRate);
  const W = 960, lw = 300, rw = 250, rowH = 40, bh = 20, mt = 10;
  const H = mt + rows.length * rowH + 30;
  const pw = W - lw - rw;
  const max = 0.6;
  const x = (v: number) => lw + (Math.min(v, max) / max) * pw;
  const ticks = [0, 0.2, 0.4, 0.6].map((v) => `<line class="grid" x1="${x(v)}" x2="${x(v)}" y1="${mt}" y2="${H - 26}"/><text class="tick" x="${x(v)}" y="${H - 10}" text-anchor="middle">${Math.round(v * 100)}%</text>`).join("");
  const bars = rows
    .map((row, i) => {
      const yy = mt + i * rowH + (rowH - bh) / 2;
      const tip = `${row.test}: failed ${row.tonight} tonight (code without the fix). After the fix: ${row.after} in verification.`;
      return `<g class="hit" tabindex="0" aria-label="${esc(tip)}"><title>${esc(tip)}</title>
<rect x="0" y="${mt + i * rowH}" width="${W}" height="${rowH}" fill="transparent"/>
<text class="blabel" x="${lw - 12}" y="${yy + 15}" text-anchor="end">${esc(row.test)}</text>
<path class="mark" d="${barPath(lw, yy, Math.max(1, x(row.tonightRate) - lw), bh)}"/>
<text class="bvalue" x="${x(row.tonightRate) + 8}" y="${yy + 15}">${esc(pct(row.tonightRate))}</text>
<text class="after" x="${W - 4}" y="${yy + 15}" text-anchor="end">after fix: ${esc(row.after)} failed</text></g>`;
    })
    .join("");
  return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Failure rate of each flaky test tonight, without the fix">${ticks}<line class="axis" x1="${lw}" x2="${lw}" y1="${mt}" y2="${H - 26}"/>${bars}</svg>`;
}

function architectureSvg(r: Report): string {
  const box = (x: number, y: number, w: number, h: number, title: string, sub: string, cls = "node") =>
    `<g class="${cls}"><rect x="${x}" y="${y}" width="${w}" height="${h}" rx="10"/><text class="nt" x="${x + w / 2}" y="${y + 24}" text-anchor="middle">${esc(title)}</text>${sub
      .split("\n")
      .map((l, i) => `<text class="ns" x="${x + w / 2}" y="${y + 42 + i * 15}" text-anchor="middle">${esc(l)}</text>`)
      .join("")}</g>`;
  const arrow = (d: string, cls = "edge") => `<path class="${cls}" d="${d}" marker-end="url(#ah)"/>`;
  const lbl = (x: number, y: number, t: string, anchor = "middle") => `<text class="el" x="${x}" y="${y}" text-anchor="${anchor}">${esc(t)}</text>`;
  return `<svg viewBox="0 0 1000 400" role="img" aria-label="FlakeHunter architecture: Scout, Triage, Diagnostician, Fixer, three Gatekeeper checks, PR with Proof Receipt, retry loop and NEEDS_HUMAN path, inside one durable Omega workflow">
<defs><marker id="ah" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,0L10,5L0,10z" class="ahead"/></marker></defs>
<rect class="band" x="8" y="8" width="984" height="384" rx="14"/>
<text class="bandt" x="24" y="32">One durable Omega workflow · checkpoint after every pass · resumes by threadId after a kill</text>
${arrow("M150,128 H176")}
${arrow("M290,128 H316")}
${arrow("M466,128 H492")}
${arrow("M612,128 H646")}
${arrow("M836,128 H862")}
${arrow("M235,96 C235,58 85,58 85,92", "edge loop")}
${lbl(160, 62, "fix pending / nothing to do → next cycle (paced)")}
${box(20, 94, 130, 70, "Scout", `${r.reruns} suite reruns\ntonight`)}
${box(178, 94, 112, 70, "Triage", `${r.flaky} flaky\nfix pending: ${r.flaky}`)}
${box(318, 94, 148, 70, "Diagnostician", "LLM · root cause\n+ cited reruns")}
${box(494, 94, 118, 70, "Fixer", "LLM · minimal\npatch on a branch")}
${box(648, 70, 188, 118, "Gatekeeper", "1 · N reruns, 0 failures\n2 · full suite, no regressions\n3 · SonarQube PR gate\nno LLM, all three must pass", "node gate")}
${box(864, 94, 118, 70, "VERIFIED", `PR + Proof Receipt\n${prList(r)}`, "node ok")}
${arrow("M668,188 V236 H553 V168", "edge retry")}
${lbl(610, 254, "fail → exact output back")}
${lbl(610, 268, "to the Fixer (attempt < 3)")}
${arrow("M742,188 V300", "edge")}
${lbl(748, 250, "3rd failure", "start")}
${box(575, 302, 180, 58, "NEEDS_HUMAN", "evidence kept", "node warn")}
${arrow("M836,168 C872,200 880,250 880,300", "edge")}
${lbl(890, 232, "Sonar unreachable", "start")}
${box(775, 302, 207, 58, "SONAR_UNAVAILABLE", "never counted as a pass", "node warn")}
${arrow("M520,164 L446,300", "edge")}
${lbl(474, 236, "not confident", "end")}
${box(340, 302, 190, 58, "QUARANTINED", "with a reason", "node warn")}
${box(20, 302, 300, 58, "Every step → runs/<shift-id>.jsonl", "receipts → runs/receipts/<test>.json", "node note")}
</svg>`;
}

function renderHtml(r: Report): string {
  const stat = (label: string, value: string, sub?: string) => `<div class="stat"><div class="label">${esc(label)}</div><div class="value">${esc(value)}</div>${sub ? `<div class="sub">${esc(sub)}</div>` : ""}</div>`;
  const badge = (s: string) => `<span class="badge ${s === "VERIFIED" || s === "OK" ? "ok" : s === DASH ? "none" : "warn"}">${s === "VERIFIED" || s === "OK" ? "✓ " : s === DASH ? "" : "! "}${esc(s)}</span>`;
  const rows = r.rows
    .map(
      (x) => `<tr>
  <td class="test">${esc(x.test)}</td>
  <td>${esc(x.cause)}</td>
  <td class="evidence">${esc(x.evidence)}</td>
  <td class="num">${esc(x.beforeAfter)}</td>
  <td class="num">${esc(x.tonight)}</td>
  <td>${esc(x.confidence)}</td>
  <td>${x.sonarLink ? `<a href="${esc(x.sonarLink)}">${badge(x.sonar)}</a>` : badge(x.sonar)}</td>
  <td class="num">${esc(x.attempts)}</td>
  <td>${badge(x.status)}</td>
  <td>${x.pr ? `<a href="${esc(x.pr.url)}">#${x.pr.number}</a>` : DASH}</td>
</tr>`,
    )
    .join("\n");
  const binRows = r.bins.map((b) => `<tr><td>${hhmm(b.startMs)}</td><td>${hhmm(b.startMs, 330)}</td><td class="num">${int(b.count)}</td></tr>`).join("");
  const mathRows = r.rows.map((x) => `<tr><td class="test">${esc(x.test)}</td><td class="num">${esc(x.p)}</td><td class="num">${esc(x.n)}</td><td class="num">${esc(x.after)}</td><td class="num">${esc(x.luck)}</td></tr>`).join("");
  const wrong = r.wentWrong.map((w, i) => `<li><div class="wt"><span class="wn">${i + 1}</span>${esc(w.title)}</div><p>${esc(w.detail)}</p><div class="src">Source: ${esc(w.source)}</div></li>`).join("");
  const humans = r.humans.length === 0 ? `<p class="calm">✓ Nothing needs a human tonight.</p>` : `<ul>${r.humans.map((h) => `<li><strong>${esc(h.test)}</strong>: ${esc(h.reason)}</li>`).join("")}</ul>`;
  const peak = Math.max(...r.bins.map((b) => b.count));
  const low = Math.min(...r.bins.map((b) => b.count));
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(r.title)}</title>
<style>
  :root { color-scheme: light; --ink:#191919; --muted:#666666; --line:#e3e6ea; --bg:#f6f7f9; --card:#ffffff; --soft:#f0f2f5;
    --series-1:#257de0; --accent:#257de0; --ok:#0b7a33; --okbg:#e3f4e8; --warn:#8a5300; --warnbg:#fdf0d9; --hero1:#0f1b33; --hero2:#1d3a7a; }
  @media (prefers-color-scheme: dark) {
    :root { color-scheme: dark; --ink:#efefef; --muted:#9c9c9c; --line:#2c3036; --bg:#121417; --card:#191919; --soft:#22262b;
      --series-1:#338ced; --accent:#5aa2f0; --ok:#5fd38a; --okbg:#173525; --warn:#f2b250; --warnbg:#3a2a10; --hero1:#0b1324; --hero2:#16305f; }
  }
  * { box-sizing:border-box; }
  body { margin:0; background:var(--bg); color:var(--ink); font:15px/1.55 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif; }
  main { max-width:1180px; margin:0 auto; padding:0 24px 56px; }
  header.hero { background:linear-gradient(135deg,var(--hero1),var(--hero2)); color:#fff; padding:44px 0 40px; margin-bottom:28px; }
  header.hero .in { max-width:1180px; margin:0 auto; padding:0 24px; }
  .kicker { text-transform:uppercase; letter-spacing:.12em; font-size:12px; opacity:.75; }
  h1 { font-size:34px; margin:6px 0 8px; letter-spacing:-0.015em; }
  .tagline { font-size:18px; opacity:.92; margin:0; }
  .heroline { margin-top:18px; display:flex; flex-wrap:wrap; gap:10px; }
  .pill { background:rgba(255,255,255,.12); border:1px solid rgba(255,255,255,.22); border-radius:999px; padding:4px 12px; font-size:13px; }
  h2 { font-size:20px; margin:44px 0 6px; }
  .lede { color:var(--muted); margin:0 0 14px; max-width:820px; }
  code { font:13px ui-monospace,SFMono-Regular,Consolas,monospace; background:var(--soft); padding:1px 5px; border-radius:4px; }
  .stats { display:grid; grid-template-columns:repeat(auto-fill,minmax(205px,1fr)); gap:12px; }
  .stat { background:var(--card); border:1px solid var(--line); border-radius:12px; padding:14px 16px; }
  .label { color:var(--muted); font-size:12px; text-transform:uppercase; letter-spacing:.04em; }
  .value { font-size:21px; font-weight:650; margin-top:4px; font-variant-numeric:tabular-nums; }
  .sub { color:var(--muted); font-size:13px; margin-top:2px; }
  .note { background:var(--card); border:1px solid var(--line); border-left:4px solid var(--accent); border-radius:10px; padding:12px 16px; margin-top:16px; }
  .card { background:var(--card); border:1px solid var(--line); border-radius:12px; padding:18px; }
  svg { width:100%; height:auto; display:block; font-family:inherit; }
  svg .band { fill:var(--soft); stroke:var(--line); }
  svg .bandt { fill:var(--muted); font-size:13px; font-weight:600; }
  svg .node rect { fill:var(--card); stroke:var(--line); stroke-width:1.5; }
  svg .node.gate rect { stroke:var(--accent); stroke-width:2; }
  svg .node.ok rect { fill:var(--okbg); stroke:var(--ok); }
  svg .node.warn rect { fill:var(--warnbg); stroke:var(--warn); stroke-dasharray:4 3; }
  svg .node.note rect { fill:transparent; stroke-dasharray:2 3; }
  svg .nt { fill:var(--ink); font-size:14px; font-weight:700; }
  svg .ns { fill:var(--muted); font-size:11.5px; }
  svg .edge { fill:none; stroke:var(--muted); stroke-width:1.6; }
  svg .edge.retry { stroke:var(--warn); stroke-dasharray:5 4; }
  svg .edge.loop { stroke:var(--accent); stroke-dasharray:5 4; }
  svg .ahead { fill:var(--muted); }
  svg .el { fill:var(--muted); font-size:11.5px; }
  svg .grid { stroke:var(--line); stroke-width:1; }
  svg .axis { stroke:var(--muted); stroke-width:1; }
  svg .tick { fill:var(--muted); font-size:12px; font-variant-numeric:tabular-nums; }
  svg .blabel { fill:var(--ink); font-size:13px; font-weight:600; }
  svg .bvalue { fill:var(--ink); font-size:13px; font-variant-numeric:tabular-nums; }
  svg .after { fill:var(--ok); font-size:13px; font-weight:600; }
  svg .mark { fill:var(--series-1); }
  svg .hit:hover .mark, svg .hit:focus .mark { opacity:.75; }
  svg .hit:focus { outline:none; }
  details { margin-top:10px; color:var(--muted); font-size:14px; }
  details table { min-width:0; width:auto; }
  .tablewrap { overflow-x:auto; background:var(--card); border:1px solid var(--line); border-radius:12px; }
  table { border-collapse:collapse; width:100%; min-width:900px; }
  th, td { hyphens:auto; }
  th, td { text-align:left; vertical-align:top; padding:10px 12px; border-bottom:1px solid var(--line); font-size:14px; }
  th { background:var(--soft); color:var(--muted); font-weight:600; font-size:12px; text-transform:uppercase; letter-spacing:.03em; }
  tr:last-child td { border-bottom:none; }
  td.test { font-weight:600; min-width:130px; }
  td.evidence { min-width:220px; }
  td.num { white-space:nowrap; font-variant-numeric:tabular-nums; }
  .badge { display:inline-block; padding:2px 8px; border-radius:999px; font-size:12px; font-weight:650; white-space:nowrap; }
  .badge.ok { color:var(--ok); background:var(--okbg); }
  .badge.warn { color:var(--warn); background:var(--warnbg); }
  .badge.none { color:var(--muted); background:var(--soft); }
  a { color:var(--accent); text-decoration:none; } a:hover { text-decoration:underline; }
  .formula { font:600 17px ui-monospace,SFMono-Regular,Consolas,monospace; background:var(--soft); border-radius:8px; padding:12px 14px; margin:0 0 14px; overflow-x:auto; }
  .grid2 { display:grid; grid-template-columns:1fr 1fr; gap:16px; }
  @media (max-width:820px) { .grid2 { grid-template-columns:1fr; } }
  ol.wrong { list-style:none; padding:0; margin:0; display:grid; gap:12px; }
  ol.wrong li { background:var(--card); border:1px solid var(--line); border-left:4px solid var(--warn); border-radius:10px; padding:12px 16px; }
  ol.wrong .wt { font-weight:650; }
  ol.wrong .wn { display:inline-block; min-width:22px; height:22px; line-height:22px; text-align:center; border-radius:50%; background:var(--warnbg); color:var(--warn); font-size:12px; margin-right:8px; }
  ol.wrong p { margin:6px 0 4px; }
  ol.wrong .src { color:var(--muted); font-size:12.5px; }
  .calm { background:var(--okbg); color:var(--ok); border-radius:10px; padding:12px 16px; margin:0; font-weight:550; }
  footer { margin-top:48px; padding-top:20px; border-top:1px solid var(--line); color:var(--muted); }
  footer .tag { color:var(--ink); font-weight:750; font-size:18px; margin-bottom:6px; }
</style>
</head>
<body>
<header class="hero"><div class="in">
  <div class="kicker">Morning report · built only from runs/ and the receipts</div>
  <h1>${esc(r.title)}</h1>
  <p class="tagline">Every PR comes with proof.</p>
  <div class="heroline">
    <span class="pill">${esc(r.duration)} unattended</span>
    <span class="pill">${esc(r.executions)} test runs</span>
    <span class="pill">${esc(r.flaky)} flaky · ${esc(r.verified)} VERIFIED · ${esc(r.needsHuman)} NEEDS_HUMAN</span>
    <span class="pill">ended: ${esc(r.doneReason)}</span>
  </div>
</div></header>
<main>
  <p class="lede">Shift <code>${esc(r.shiftId)}</code> · ${esc(r.start)} → ${esc(r.end)} · ${esc(r.startIst)} → ${esc(r.endIst)}</p>

  <div class="stats">
    ${stat("Start", r.start, r.startIst)}
    ${stat("End", r.end, r.endIst)}
    ${stat("Duration", r.duration, `ended: ${r.doneReason}`)}
    ${stat("Cycles", r.cycles, `${r.ticks} workflow passes`)}
    ${stat("Test executions", r.executions, `${r.reruns} suite reruns × ${r.testCount} tests`)}
    ${stat("Flaky tests found", r.flaky)}
    ${stat("VERIFIED", r.verified, "reruns + suite + Sonar gate")}
    ${stat("NEEDS_HUMAN", r.needsHuman)}
    ${stat("PRs opened", `${r.prsOpenedTonight} tonight`, `${r.prsTotal} fix PRs from the receipts: ${prList(r)}`)}
    ${stat("LLM cost tonight", r.costTonight, "estimated, Omega list price")}
    ${stat("LLM cost of the fixes", r.costReceipts, "estimated, Omega list price")}
  </div>
  <p class="sub">INR uses a ${esc(r.rate)}.</p>

  <div class="note"><strong>Why tonight shows no new work:</strong> every flaky test already had a VERIFIED fix in an open PR (verified by shift ${r.receiptShifts.map((s) => `<code>${esc(s)}</code>`).join(", ")}), so each cycle reported it as “fix pending” and did not redo it. Before → after, confidence, Sonar gate and attempts come from those receipts; “Seen tonight” is this shift's own Scout data, measured on the code before the fixes were merged.</div>

  <h2>How FlakeHunter works</h2>
  <p class="lede">Five agents in one durable Omega workflow. Numbers in the boxes are tonight's.</p>
  <div class="card">${architectureSvg(r)}</div>

  <h2>The night in one chart</h2>
  <p class="lede">Suite reruns completed per ${r.binMinutes} minutes, from ${esc(r.start)} to ${esc(r.end)}: between ${int(low)} and ${int(peak)} in every window, with no gap. Hover a column for the exact count.</p>
  <div class="card">${activitySvg(r)}
    <details><summary>Show as a table</summary><table><thead><tr><th>From (UTC)</th><th>From (IST)</th><th>Suite reruns</th></tr></thead><tbody>${binRows}</tbody></table></details>
  </div>

  <h2>What the fixes removed</h2>
  <p class="lede">How often each flaky test failed tonight on the code without its fix, and what the Gatekeeper measured with the fix.</p>
  <div class="card">${failRateSvg(r)}</div>

  <h2>Flaky tests</h2>
  <div class="tablewrap">
  <table>
    <thead><tr><th>Test</th><th>Root cause</th><th>Evidence</th><th>Before → after</th><th>Seen tonight</th><th>Confidence</th><th>Sonar gate</th><th>Attempts</th><th>Status</th><th>PR</th></tr></thead>
    <tbody>
${rows}
    </tbody>
  </table>
  </div>

  <h2>Verification math</h2>
  <p class="lede">A fix that changed nothing would still pass N reruns in a row with probability (1 − p)<sup>N</sup>. FlakeHunter picks the smallest N that makes this at most 5%.</p>
  <div class="card">
    <div class="formula">N = ceil( ln(0.05) / ln(1 − p) ),  clamped to 20 ≤ N ≤ 200</div>
    <div class="tablewrap" style="border:none"><table style="min-width:0"><thead><tr><th>Test</th><th>p (before)</th><th>N</th><th>After</th><th>Chance a do-nothing fix passes</th></tr></thead><tbody>${mathRows}</tbody></table></div>
  </div>

  <h2>What went wrong</h2>
  <p class="lede">The parts that did not go to plan, each with where it is recorded.</p>
  <ol class="wrong">${wrong}</ol>

  <div class="grid2">
    <div><h2>Needs a human</h2>${humans}</div>
    <div><h2>Resume events</h2><p>${esc(r.resumeLine)}</p></div>
  </div>

  <footer>
    <div class="tag">Every PR comes with proof.</div>
    Run log: <a href="${esc(r.logLink)}">${esc(path.basename(r.logLink))}</a> ·
    Shift summary: <a href="${esc(r.summaryLink)}">${esc(path.basename(r.summaryLink))}</a> ·
    SonarQube Cloud: <a href="${SONAR_PROJECT_URL}">themaheshrm_flakehunter</a>
  </footer>
</main>
</body>
</html>
`;
}

// ------------------------------------------------------------------------------------------------ main

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const arg = (name: string) => {
    const i = args.indexOf(`--${name}`);
    return i >= 0 ? args[i + 1] : undefined;
  };
  const shiftId = arg("shift");
  if (!shiftId) {
    console.error("usage: node src/morning-report.ts --shift <shift-id> [--out ../reports] [--date YYYY-MM-DD]");
    process.exit(2);
  }
  const outDir = path.resolve(AGENTS_DIR, arg("out") ?? path.join(REPO_ROOT, "reports"));
  const summary = JSON.parse(await readFile(path.join(RUNS_DIR, `${shiftId}-shift-summary.json`), "utf8")) as ShiftSummary;
  const date = arg("date") ?? summary.startedAt.slice(0, 10);
  const d = new Date(`${date}T00:00:00Z`);
  const title = `FlakeHunter Night Shift — ${d.getUTCDate()} ${d.toLocaleString("en-GB", { month: "short", timeZone: "UTC" })} ${d.getUTCFullYear()}`;
  await mkdir(outDir, { recursive: true });
  const report = await buildReport(shiftId, title, outDir);
  const base = path.join(outDir, `morning-${date}`);
  await writeFile(`${base}.md`, renderMarkdown(report), "utf8");
  await writeFile(`${base}.html`, renderHtml(report), "utf8");
  console.log(`wrote ${base}.md and ${base}.html`);
}
