import type { Fix, FlakyTest, PullRequest, Repository } from "@/types";
import { ROOT_CAUSES } from "@/lib/domain";
import { latestAttempt, verificationChecks } from "@/lib/verification";
import { diffStats } from "@/lib/diff";

export interface ProofReceipt {
  receiptId: string;
  schema: "flakehunter.proof-receipt/v1";
  dataSource: Fix["source"];
  generatedAt: string;
  repository: { fullName: string; branch: string };
  pullRequest: { number: number; url: string | null; branch: string; isDemoRecord: boolean };
  test: { id: string; name: string; file: string };
  rootCause: { category: string; summary: string; confidence: number; evidence: string[] };
  before: { executions: number; failures: number; flakeRate: number };
  after: { executions: number; failures: number; flakeRate: number };
  patch: { summary: string; files: { path: string; additions: number; deletions: number }[] };
  regression: { total: number; passed: number; failed: number } | null;
  qualityGate: { status: string; analysisSource: string; newIssues: number } | null;
  repairAttempts: { count: number; limit: number; outcomes: string[] };
  cost: { usd: number; inr: number; usdToInrRate: number; tokens: number; model: string };
  durationMs: number;
  checks: { label: string; passed: boolean | null }[];
}

export function buildReceipt(fix: Fix, test: FlakyTest, repo: Repository, pr: PullRequest, usdToInr: number): ProofReceipt {
  const last = latestAttempt(fix)!;
  const usd = +fix.attempts.reduce((s, a) => s + a.costUsd, 0).toFixed(4);
  return {
    receiptId: `FHR-${fix.id.replace(/^fix_/, "").toUpperCase()}`,
    schema: "flakehunter.proof-receipt/v1",
    dataSource: fix.source,
    generatedAt: fix.completedAt ?? fix.createdAt,
    repository: { fullName: repo.fullName, branch: pr.base },
    pullRequest: { number: pr.number, url: pr.url, branch: pr.branch, isDemoRecord: pr.url == null },
    test: { id: test.id, name: test.name, file: test.file },
    rootCause: {
      category: ROOT_CAUSES[fix.rootCause].label,
      summary: fix.diagnosisSummary,
      confidence: test.confidence,
      evidence: test.evidence.map((e) => `${e.title}: ${e.detail}`),
    },
    before: { ...fix.before, flakeRate: fix.before.failures / Math.max(1, fix.before.executions) },
    after: {
      executions: fix.after?.executions ?? 0,
      failures: fix.after?.failures ?? 0,
      flakeRate: fix.after ? fix.after.failures / Math.max(1, fix.after.executions) : 0,
    },
    patch: {
      summary: last.patchSummary,
      files: last.files.map((f) => {
        const s = diffStats(f.before, f.after);
        return { path: f.path, additions: s.additions, deletions: s.deletions };
      }),
    },
    regression: last.regression ? { total: last.regression.total, passed: last.regression.passed, failed: last.regression.failed } : null,
    qualityGate: last.sonar ? { status: last.sonar.qualityGate, analysisSource: last.sonar.source, newIssues: last.sonar.newIssues.length } : null,
    repairAttempts: { count: fix.attempts.length, limit: fix.maxAttempts, outcomes: fix.attempts.map((a) => a.outcome) },
    cost: { usd, inr: +(usd * usdToInr).toFixed(2), usdToInrRate: usdToInr, tokens: fix.attempts.reduce((s, a) => s + a.tokens, 0), model: fix.model },
    durationMs: fix.totalDurationMs,
    checks: verificationChecks(fix).map((c) => ({ label: c.label, passed: c.passed })),
  };
}

/** Stable JSON (sorted keys) so the fingerprint is reproducible. */
export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (value && typeof value === "object") {
    const obj = value as Record<string, unknown>;
    return `{${Object.keys(obj)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${canonicalJson(obj[k])}`)
      .join(",")}}`;
  }
  return JSON.stringify(value);
}

export async function sha256Hex(text: string): Promise<string> {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export function receiptMarkdown(r: ProofReceipt, fingerprint: string) {
  const pct = (x: number) => `${(x * 100).toFixed(1)}%`;
  const lines = [
    `# FlakeHunter Proof Receipt ${r.receiptId}`,
    r.dataSource !== "live" ? `> ${r.dataSource === "demo" ? "DEMO DATA" : "SIMULATED"}: not produced by live integrations.` : "",
    "",
    `- **Repository:** ${r.repository.fullName} (${r.repository.branch})`,
    `- **Pull request:** #${r.pullRequest.number}${r.pullRequest.url ? ` ${r.pullRequest.url}` : " (demo record, not on GitHub)"}`,
    `- **Test:** \`${r.test.name}\``,
    `- **Root cause:** ${r.rootCause.category}: ${r.rootCause.summary}`,
    `- **Before:** ${r.before.failures}/${r.before.executions} failed (${pct(r.before.flakeRate)})`,
    `- **After:** ${r.after.failures}/${r.after.executions} failed (${pct(r.after.flakeRate)})`,
    `- **Patch:** ${r.patch.summary} (${r.patch.files.map((f) => `${f.path} +${f.additions}/-${f.deletions}`).join(", ")})`,
    `- **Regression:** ${r.regression ? `${r.regression.passed}/${r.regression.total} passed` : "not run"}`,
    `- **SonarQube Quality Gate:** ${r.qualityGate?.status ?? "not run"}`,
    `- **Repair attempts:** ${r.repairAttempts.count}/${r.repairAttempts.limit}`,
    `- **Cost:** USD ${r.cost.usd.toFixed(4)} / INR ${r.cost.inr.toFixed(2)} (${r.cost.model})`,
    `- **Generated:** ${r.generatedAt}`,
    "",
    `Fingerprint: \`sha256:${fingerprint}\``,
  ];
  return lines.filter((l, i) => l !== "" || lines[i - 1] !== "").join("\n");
}
