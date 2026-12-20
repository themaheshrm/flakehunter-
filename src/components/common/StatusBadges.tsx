import { AlertTriangle, CheckCircle2, CircleDashed, CircleDot, Loader2, OctagonX, PauseCircle, ShieldAlert, ShieldCheck, ShieldQuestion, StopCircle, XCircle } from "lucide-react";
import type { ExecutionStatus, FixVerdict, PrStatus, QualityGateStatus, Severity, TestStatus } from "@/types";
import { Badge } from "@/components/ui/badge";
import { SEVERITY_META, TEST_STATUS_META } from "@/lib/domain";

export function SeverityBadge({ severity }: { severity: Severity }) {
  const m = SEVERITY_META[severity];
  const dot = { bad: "bg-bad", warn: "bg-warn", info: "bg-info", neutral: "bg-ink-4" }[m.tone];
  return (
    <span className="inline-flex items-center gap-1.5 text-[12px] text-ink-2">
      <span className={`size-1.5 rounded-full ${dot}`} aria-hidden />
      {m.label}
    </span>
  );
}

export function TestStatusBadge({ status }: { status: TestStatus }) {
  const m = TEST_STATUS_META[status];
  const Icon = { detected: CircleDot, investigating: Loader2, fix_in_progress: Loader2, verified: CheckCircle2, needs_review: AlertTriangle, quarantined: CircleDashed }[status];
  return (
    <Badge tone={m.tone}>
      <Icon className={status === "investigating" || status === "fix_in_progress" ? "animate-spin" : ""} />
      {m.label}
    </Badge>
  );
}

export function VerdictBadge({ verdict, large }: { verdict: FixVerdict; large?: boolean }) {
  const cls = large ? "h-6 px-2 text-xs" : "";
  switch (verdict) {
    case "verified":
      return <Badge tone="ok" className={`font-semibold tracking-wide ${cls}`}><ShieldCheck />VERIFIED</Badge>;
    case "needs_review":
      return <Badge tone="warn" className={`font-semibold tracking-wide ${cls}`}><ShieldAlert />NEEDS HUMAN REVIEW</Badge>;
    case "rejected":
      return <Badge tone="bad" className={`font-semibold tracking-wide ${cls}`}><OctagonX />NOT VERIFIED</Badge>;
    default:
      return <Badge tone="accent" className={`font-semibold tracking-wide ${cls}`}><ShieldQuestion />VALIDATING</Badge>;
  }
}

export function QualityGateBadge({ status }: { status: QualityGateStatus | null | undefined }) {
  if (status === "OK") return <Badge tone="ok"><CheckCircle2 />Passed</Badge>;
  if (status === "ERROR") return <Badge tone="bad"><XCircle />Failed</Badge>;
  return <Badge tone="neutral"><CircleDashed />Not analyzed</Badge>;
}

export function PrStatusBadge({ status }: { status: PrStatus }) {
  const map = {
    open: { tone: "ok" as const, label: "Open" },
    merged: { tone: "accent" as const, label: "Merged" },
    closed: { tone: "neutral" as const, label: "Closed" },
    draft: { tone: "outline" as const, label: "Draft" },
  }[status];
  return <Badge tone={map.tone}>{map.label}</Badge>;
}

export function ExecutionStatusBadge({ status }: { status: ExecutionStatus }) {
  switch (status) {
    case "running":
      return <Badge tone="accent"><span className="size-1.5 rounded-full bg-accent animate-pulse-dot" />Running</Badge>;
    case "paused":
      return <Badge tone="info"><PauseCircle />Paused</Badge>;
    case "stopped":
      return <Badge tone="neutral"><StopCircle />Stopped</Badge>;
    case "interrupted":
      return <Badge tone="warn"><AlertTriangle />Interrupted</Badge>;
    case "completed":
      return <Badge tone="ok"><CheckCircle2 />Completed</Badge>;
    case "needs_review":
      return <Badge tone="warn"><ShieldAlert />Needs review</Badge>;
  }
}
