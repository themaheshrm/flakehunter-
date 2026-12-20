import { Link } from "react-router-dom";
import { ArrowRight, CheckCircle2, Play, ReceiptText } from "lucide-react";
import type { Fix } from "@/types";
import { PageHeader } from "@/components/common/PageHeader";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/common/EmptyState";
import { SourceBadge } from "@/components/common/SourceBadge";
import { useData } from "@/state/selectors";
import { useNewAnalysis } from "@/features/analysis/NewAnalysisDialog";
import { fixVerdict } from "@/lib/verification";
import { ROOT_CAUSES } from "@/lib/domain";
import { formatDate, formatPercent, formatUsd } from "@/lib/format";

function MiniReceipt({ fix }: { fix: Fix }) {
  const { testById, repoById, prById } = useData({ scoped: false });
  const t = testById[fix.testId];
  const pr = fix.prId ? prById[fix.prId] : null;
  const cost = fix.attempts.reduce((s, a) => s + a.costUsd, 0);
  return (
    <Link to={`/receipts/${fix.id}`} className="group block">
      <Card className="relative overflow-hidden transition-all group-hover:-translate-y-0.5 group-hover:border-border-strong group-hover:shadow-pop">
        <div className="flex h-0.5"><span className="flex-1 bg-ink" /><span className="w-12 bg-accent" /><span className="w-6 bg-ok" /></div>
        <div className="px-4 pb-3 pt-3.5">
          <div className="flex items-center justify-between">
            <span className="font-mono text-[11px] text-ink-4">FHR-{fix.id.replace(/^fix_/, "").toUpperCase()}</span>
            <span className="inline-flex items-center gap-1 rounded border border-ok/50 px-1.5 py-0.5 text-[10px] font-bold tracking-[0.1em] text-ok-ink"><CheckCircle2 className="size-3" />VERIFIED</span>
          </div>
          <div className="mt-2.5 truncate font-mono text-[13px] font-medium text-ink">{t?.suite}</div>
          <div className="text-[11px] text-ink-4">{repoById[fix.repoId]?.fullName} · PR #{pr?.number}</div>
          <div className="mt-3 flex items-end justify-between border-t border-dashed border-border-strong pt-3">
            <div className="flex items-baseline gap-2 tabular">
              <span className="text-[18px] font-semibold text-bad-ink">{formatPercent(fix.before.failures / fix.before.executions)}</span>
              <span className="text-ink-4">→</span>
              <span className="text-[18px] font-semibold text-ok-ink">{formatPercent((fix.after?.failures ?? 0) / Math.max(1, fix.after?.executions ?? 1))}</span>
            </div>
            <span className="text-[11px] text-ink-3">{fix.before.executions + (fix.after?.executions ?? 0)} runs</span>
          </div>
          <div className="mt-2 flex items-center justify-between text-[11px] text-ink-3">
            <span>{ROOT_CAUSES[fix.rootCause].label} · {fix.attempts.length} attempt{fix.attempts.length === 1 ? "" : "s"} · {formatUsd(cost, 3)}</span>
            <SourceBadge source={fix.source} compact />
          </div>
        </div>
        <div className="flex items-center justify-between border-t border-border bg-canvas px-4 py-2 text-xs text-ink-3">
          {fix.completedAt ? formatDate(fix.completedAt) : ""}
          <span className="inline-flex items-center gap-1 font-medium text-ink-2 group-hover:text-ink">Open receipt <ArrowRight className="size-3" /></span>
        </div>
      </Card>
    </Link>
  );
}

export default function Receipts() {
  const { fixes } = useData();
  const open = useNewAnalysis();
  const receipts = fixes.filter((f) => f.prId && fixVerdict(f) === "verified").sort((a, b) => (b.completedAt ?? "").localeCompare(a.completedAt ?? ""));
  return (
    <>
      <PageHeader
        title="Proof Receipts"
        description="Every verified pull request ships with a receipt: the evidence that the test was flaky, what caused it, what changed, and proof that it is now stable and clean."
      />
      <div className="mb-5 grid gap-3 rounded-lg border border-border bg-surface p-4 text-[13px] md:grid-cols-3">
        {[
          ["Reviewers trust it", "Before/after execution counts replace “seems fixed” with numbers."],
          ["Tamper-evident", "Each receipt carries a SHA-256 fingerprint of its canonical contents."],
          ["Portable", "Copy as Markdown for the PR, export JSON for audits, or print to PDF."],
        ].map(([t, d]) => (
          <div key={t}>
            <div className="font-medium text-ink">{t}</div>
            <div className="text-xs text-ink-3">{d}</div>
          </div>
        ))}
      </div>
      {receipts.length ? (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {receipts.map((f) => <MiniReceipt key={f.id} fix={f} />)}
        </div>
      ) : (
        <Card>
          <EmptyState icon={ReceiptText} title="No receipts yet" description="A receipt is issued when a fix passes every validation check and a pull request is opened." action={<Button variant="primary" onClick={() => open()}><Play /> Start New Analysis</Button>} />
        </Card>
      )}
    </>
  );
}
