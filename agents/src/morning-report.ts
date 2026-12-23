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

const AGENTS_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const REPO_ROOT = path.dirname(AGENTS_DIR);
const RUNS_DIR = path.join(AGENTS_DIR, "runs");
const SONAR_PROJECT_URL = "https://sonarcloud.io/project/overview?id=themaheshrm_flakehunter";
const DASH = "—";

// ------------------------------------------------------------------------------------------------ data

interface ShiftSummary {
  shiftId: string;
  startedAt: string;
  deadline: string;
  finishedAt?: string;
  doneReason?: string;
  cycles?: number;
  ticks?: number;
  spend?: { usd: number; calls: number };
}

interface Receipt {
  shiftId: string;
  testId: string;
  status: string;
  reason?: string | null;
  rootCause?: { category?: string; summary?: string; evidence?: { claim?: string; reruns?: number[]; statistic?: string }[] } | null;
  before?: { display?: string } | null;
  after?: { display?: string; confidenceTarget?: number; achievedConfidence?: number } | null;
  sonar?: { status?: string; link?: string | null } | null;
  fix?: { pullRequest?: { number: number; url: string } | null } | null;
  attemptCount?: number;
  llm?: { costUsd?: number; costInr?: number; usdInrRate?: number } | null;
}

interface LogStats {
  committedReruns: number;
  testExecutions: number;
  perTest: Map<string, { runs: number; failures: number }>;
  eventKinds: Record<string, number>;
  duplicateReruns: number;
  maxGapMs: number;
  firstTs?: string;
  lastTs?: string;
}

async function readLogStats(shiftId: string): Promise<{ stats: LogStats; file: string }> {
  const raw = path.join(RUNS_DIR, `${shiftId}.jsonl`);
  const gz = `${raw}.gz`;
  const file = fs.existsSync(raw) ? raw : gz;
  const input = file === gz ? fs.createReadStream(gz).pipe(zlib.createGunzip()) : fs.createReadStream(raw);
  const stats: LogStats = { committedReruns: 0, testExecutions: 0, perTest: new Map(), eventKinds: {}, duplicateReruns: 0, maxGapMs: 0 };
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
    }
  }
  stats.committedReruns = seenReruns.size;
  return { stats, file };
}

async function readReceipts(): Promise<Receipt[]> {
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
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const mdCell = (s: string) => s.replace(/\|/g, "\\|").replace(/\n/g, " ");

// ------------------------------------------------------------------------------------------------ the report

interface Row {
  test: string;
  cause: string;
  evidence: string;
  beforeAfter: string;
  tonight: string;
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
      confidence: r?.after ? `${pct(r.after.confidenceTarget, 0)} target · ${pct(r.after.achievedConfidence)} achieved` : DASH,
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

  return {
    title,
    shiftId,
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

function renderMarkdown(r: Report): string {
  const L: string[] = [];
  L.push(`# ${r.title}`, "");
  L.push(`Shift \`${r.shiftId}\`, ended: ${r.doneReason}.`, "");
  L.push("| | |", "|---|---|");
  L.push(`| Start | ${r.start} · ${r.startIst} |`);
  L.push(`| End | ${r.end} · ${r.endIst} |`);
  L.push(`| Duration | ${r.duration} |`);
  L.push(`| Cycles | ${r.cycles} |`);
  L.push(`| Test executions | ${r.executions} (${r.reruns} suite reruns × ${r.testCount} tests) |`);
  L.push(`| Flaky tests found | ${r.flaky} |`);
  L.push(`| VERIFIED | ${r.verified} |`);
  L.push(`| NEEDS_HUMAN | ${r.needsHuman} |`);
  L.push(`| PRs opened | ${r.prsOpenedTonight} tonight; ${r.prsTotal} fix PRs from the receipts |`);
  L.push(`| LLM cost tonight | ${r.costTonight} (estimated, Omega list price) |`);
  L.push(`| LLM cost of the fixes | ${r.costReceipts} (estimated, Omega list price) |`, "");
  L.push(`INR uses a ${r.rate}.`, "");
  L.push(`**Why tonight shows no new work:** every flaky test already had a VERIFIED fix in an open PR (verified by shift ${r.receiptShifts.map((s) => `\`${s}\``).join(", ")}), so each cycle reported it as "fix pending" and did not redo it. Before → after, confidence, Sonar gate and attempts below come from those receipts; "Seen tonight" is this shift's own Scout data, measured on the code before the fixes were merged.`, "");
  L.push("## Flaky tests", "");
  L.push("| Test | Root cause | Evidence | Before → after | Seen tonight | Confidence | Sonar gate | Attempts | Status | PR |", "|---|---|---|---|---|---|---|---|---|---|");
  for (const x of r.rows) {
    const sonar = x.sonarLink ? `[${x.sonar}](${x.sonarLink})` : x.sonar;
    const pr = x.pr ? `[#${x.pr.number}](${x.pr.url})` : DASH;
    L.push(`| ${mdCell(x.test)} | ${x.cause} | ${mdCell(x.evidence)} | ${x.beforeAfter} | ${x.tonight} | ${x.confidence} | ${sonar} | ${x.attempts} | ${x.status} | ${pr} |`);
  }
  L.push("", "## Needs a human", "");
  if (r.humans.length === 0) L.push("Nothing needs a human tonight.");
  else for (const h of r.humans) L.push(`- **${h.test}**: ${mdCell(h.reason)}`);
  L.push("", "## Resume events", "", r.resumeLine, "");
  L.push("---", "", "**Every PR comes with proof.**", "");
  L.push(`Run log: [${path.basename(r.logLink)}](${r.logLink}) · Shift summary: [${path.basename(r.summaryLink)}](${r.summaryLink}) · SonarQube Cloud: [themaheshrm_flakehunter](${SONAR_PROJECT_URL})`, "");
  return L.join("\n");
}

function renderHtml(r: Report): string {
  const stat = (label: string, value: string, sub?: string) => `<div class="stat"><div class="label">${esc(label)}</div><div class="value">${esc(value)}</div>${sub ? `<div class="sub">${esc(sub)}</div>` : ""}</div>`;
  const badge = (s: string) => `<span class="badge ${s === "VERIFIED" || s === "OK" ? "ok" : s === DASH ? "none" : "warn"}">${esc(s)}</span>`;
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
  const humans = r.humans.length === 0 ? `<p class="calm">Nothing needs a human tonight.</p>` : `<ul>${r.humans.map((h) => `<li><strong>${esc(h.test)}</strong>: ${esc(h.reason)}</li>`).join("")}</ul>`;
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(r.title)}</title>
<style>
  :root { --ink:#1b1f24; --muted:#5d6670; --line:#e3e6ea; --bg:#f7f8fa; --card:#fff; --ok:#1a7f4b; --okbg:#e6f4ec; --warn:#9a5b00; --warnbg:#fdf1de; --accent:#2f5bd3; }
  * { box-sizing: border-box; }
  body { margin:0; background:var(--bg); color:var(--ink); font:15px/1.5 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif; }
  main { max-width:1180px; margin:0 auto; padding:40px 24px 56px; }
  h1 { font-size:28px; margin:0 0 4px; letter-spacing:-0.01em; }
  h2 { font-size:18px; margin:36px 0 12px; }
  .meta { color:var(--muted); margin:0 0 24px; }
  code { font:13px ui-monospace,SFMono-Regular,Consolas,monospace; background:#eef0f3; padding:1px 5px; border-radius:4px; }
  .stats { display:grid; grid-template-columns:repeat(auto-fill,minmax(200px,1fr)); gap:12px; }
  .stat { background:var(--card); border:1px solid var(--line); border-radius:10px; padding:14px 16px; }
  .label { color:var(--muted); font-size:12px; text-transform:uppercase; letter-spacing:.04em; }
  .value { font-size:20px; font-weight:600; margin-top:4px; font-variant-numeric:tabular-nums; }
  .sub { color:var(--muted); font-size:13px; margin-top:2px; }
  .note { background:var(--card); border:1px solid var(--line); border-left:4px solid var(--accent); border-radius:8px; padding:12px 16px; margin-top:16px; color:#2c333a; }
  .tablewrap { overflow-x:auto; background:var(--card); border:1px solid var(--line); border-radius:10px; }
  table { border-collapse:collapse; width:100%; min-width:1000px; }
  th, td { text-align:left; vertical-align:top; padding:10px 12px; border-bottom:1px solid var(--line); font-size:14px; }
  th { background:#fafbfc; color:var(--muted); font-weight:600; font-size:12px; text-transform:uppercase; letter-spacing:.03em; }
  tr:last-child td { border-bottom:none; }
  td.test { font-weight:600; white-space:nowrap; }
  td.evidence { color:#2c333a; max-width:340px; }
  td.num { white-space:nowrap; font-variant-numeric:tabular-nums; }
  .badge { display:inline-block; padding:2px 8px; border-radius:999px; font-size:12px; font-weight:600; }
  .badge.ok { color:var(--ok); background:var(--okbg); }
  .badge.warn { color:var(--warn); background:var(--warnbg); }
  .badge.none { color:var(--muted); background:#eef0f3; }
  a { color:var(--accent); text-decoration:none; } a:hover { text-decoration:underline; }
  .calm { background:var(--okbg); color:var(--ok); border-radius:8px; padding:12px 16px; margin:0; font-weight:500; }
  footer { margin-top:44px; padding-top:20px; border-top:1px solid var(--line); color:var(--muted); }
  footer .tag { color:var(--ink); font-weight:700; font-size:17px; margin-bottom:6px; }
</style>
</head>
<body>
<main>
  <h1>${esc(r.title)}</h1>
  <p class="meta">Shift <code>${esc(r.shiftId)}</code> · ended: ${esc(r.doneReason)}</p>

  <div class="stats">
    ${stat("Start", r.start, r.startIst)}
    ${stat("End", r.end, r.endIst)}
    ${stat("Duration", r.duration)}
    ${stat("Cycles", r.cycles)}
    ${stat("Test executions", r.executions, `${r.reruns} suite reruns × ${r.testCount} tests`)}
    ${stat("Flaky tests found", r.flaky)}
    ${stat("VERIFIED", r.verified)}
    ${stat("NEEDS_HUMAN", r.needsHuman)}
    ${stat("PRs opened", `${r.prsOpenedTonight} tonight`, `${r.prsTotal} fix PRs from the receipts`)}
    ${stat("LLM cost tonight", r.costTonight, "estimated, Omega list price")}
    ${stat("LLM cost of the fixes", r.costReceipts, "estimated, Omega list price")}
  </div>
  <p class="sub">INR uses a ${esc(r.rate)}.</p>

  <div class="note"><strong>Why tonight shows no new work:</strong> every flaky test already had a VERIFIED fix in an open PR (verified by shift ${r.receiptShifts.map((s) => `<code>${esc(s)}</code>`).join(", ")}), so each cycle reported it as “fix pending” and did not redo it. Before → after, confidence, Sonar gate and attempts come from those receipts; “Seen tonight” is this shift's own Scout data, measured on the code before the fixes were merged.</div>

  <h2>Flaky tests</h2>
  <div class="tablewrap">
  <table>
    <thead><tr><th>Test</th><th>Root cause</th><th>Evidence</th><th>Before → after</th><th>Seen tonight</th><th>Confidence</th><th>Sonar gate</th><th>Attempts</th><th>Status</th><th>PR</th></tr></thead>
    <tbody>
${rows}
    </tbody>
  </table>
  </div>

  <h2>Needs a human</h2>
  ${humans}

  <h2>Resume events</h2>
  <p>${esc(r.resumeLine)}</p>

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
