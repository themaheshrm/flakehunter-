import { AlertTriangle, Bug, CheckCircle2, Info, LockKeyhole, ShieldAlert, Sparkles, XCircle } from "lucide-react";
import type { Rating, SonarAnalysis } from "@/types";
import { Badge } from "@/components/ui/badge";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { formatDateTime } from "@/lib/format";
import { cn } from "@/lib/utils";

const RATING_CLS: Record<Rating, string> = {
  A: "bg-ok text-white",
  B: "bg-[#84cc16] text-white",
  C: "bg-warn text-white",
  D: "bg-[#ea580c] text-white",
  E: "bg-bad text-white",
};

function RatingTile({ label, rating }: { label: string; rating: Rating }) {
  return (
    <div className="flex items-center justify-between rounded-md border border-border px-3 py-2">
      <span className="text-xs text-ink-3">{label}</span>
      <span className={cn("grid size-6 place-items-center rounded-full text-[12px] font-bold", RATING_CLS[rating])}>{rating}</span>
    </div>
  );
}

export function SonarPanel({ analysis, attempt }: { analysis: SonarAnalysis | null; attempt?: number }) {
  if (!analysis)
    return (
      <div className="flex items-center gap-2 rounded-lg border border-dashed border-border px-4 py-6 text-[13px] text-ink-3">
        <Info className="size-4" /> No SonarQube analysis for this attempt. The patch was rejected by the Gatekeeper before quality analysis.
      </div>
    );
  const ok = analysis.qualityGate === "OK";
  return (
    <div className="space-y-4">
      {analysis.source !== "live" && (
        <div className="flex items-start gap-2 rounded-md border border-accent/20 bg-accent-soft/50 px-3 py-2 text-xs text-accent-ink">
          <Sparkles className="mt-0.5 size-3.5 shrink-0" />
          <span>
            <b>{analysis.source === "demo" ? "Demo data" : "Simulated analysis"}.</b> These values come from the scripted scenario, not a real SonarQube server. Configure <code className="font-mono">SONAR_HOST_URL</code> and <code className="font-mono">SONAR_TOKEN</code> on the backend for live scans.
          </span>
        </div>
      )}
      <div className={cn("flex flex-wrap items-center gap-4 rounded-lg border px-4 py-3", ok ? "border-ok/30 bg-ok-soft/60" : "border-bad/25 bg-bad-soft/60")}>
        {ok ? <CheckCircle2 className="size-7 text-ok" /> : <XCircle className="size-7 text-bad" />}
        <div className="flex-1">
          <div className={cn("text-[15px] font-semibold", ok ? "text-ok-ink" : "text-bad-ink")}>Quality Gate {ok ? "Passed" : "Failed"}</div>
          <div className="text-xs text-ink-3">
            {analysis.projectKey} · <span className="font-mono">{analysis.branch}</span>
            {attempt ? ` · attempt ${attempt}` : ""} · {formatDateTime(analysis.analyzedAt)}
          </div>
        </div>
        {!ok && <Badge tone="warn"><AlertTriangle />Findings returned to Fixer</Badge>}
      </div>

      <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
        {[
          { label: "Bugs", value: analysis.bugs, icon: Bug },
          { label: "Vulnerabilities", value: analysis.vulnerabilities, icon: LockKeyhole },
          { label: "Code smells", value: analysis.codeSmells, icon: AlertTriangle },
          { label: "Security hotspots", value: analysis.securityHotspots, icon: ShieldAlert },
        ].map((m) => (
          <div key={m.label} className="rounded-md border border-border px-3 py-2.5">
            <div className="flex items-center justify-between text-xs text-ink-3">{m.label}<m.icon className="size-3.5 text-ink-4" /></div>
            <div className={cn("mt-1 text-[20px] font-semibold tabular", m.value > 0 ? "text-bad-ink" : "text-ink")}>{m.value}</div>
            <div className="text-[10px] text-ink-4">on new code</div>
          </div>
        ))}
      </div>

      <div className="grid gap-2 md:grid-cols-3">
        <RatingTile label="Reliability" rating={analysis.reliability} />
        <RatingTile label="Security" rating={analysis.security} />
        <RatingTile label="Maintainability" rating={analysis.maintainability} />
      </div>

      <div className="overflow-hidden rounded-lg border border-border">
        <div className="border-b border-border bg-canvas px-3 py-2 text-xs font-medium text-ink">Quality Gate conditions</div>
        <Table>
          <THead>
            <TR><TH>Metric</TH><TH>Condition</TH><TH>Actual</TH><TH>Status</TH></TR>
          </THead>
          <TBody>
            {analysis.conditions.map((c) => (
              <TR key={c.metric}>
                <TD className="text-ink">{c.metric}</TD>
                <TD className="font-mono text-[12px]">{c.comparator === "GT" ? "≤" : "≥"} {c.threshold}</TD>
                <TD className="font-mono text-[12px]">{c.actual}</TD>
                <TD>{c.status === "OK" ? <Badge tone="ok"><CheckCircle2 />OK</Badge> : <Badge tone="bad"><XCircle />Error</Badge>}</TD>
              </TR>
            ))}
          </TBody>
        </Table>
      </div>

      {analysis.newIssues.length > 0 && (
        <div className="overflow-hidden rounded-lg border border-border">
          <div className="border-b border-border bg-canvas px-3 py-2 text-xs font-medium text-ink">New issues</div>
          <ul className="divide-y divide-border">
            {analysis.newIssues.map((i) => (
              <li key={i.rule + i.line} className="px-3 py-2.5">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge tone={i.severity === "CRITICAL" || i.severity === "BLOCKER" ? "bad" : "warn"}>{i.severity}</Badge>
                  <Badge tone="neutral">{i.type.replace("_", " ")}</Badge>
                  <span className="font-mono text-[11px] text-ink-3">{i.rule}</span>
                </div>
                <p className="mt-1 text-[13px] text-ink">{i.message}</p>
                <p className="font-mono text-[11px] text-ink-4">{i.file}:{i.line}</p>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
