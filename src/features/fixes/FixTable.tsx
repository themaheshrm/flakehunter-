import { useNavigate } from "react-router-dom";
import type { Fix, FlakyTest, PullRequest, Repository } from "@/types";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { QualityGateBadge, VerdictBadge } from "@/components/common/StatusBadges";
import { RootCauseTag } from "@/components/common/RootCauseTag";
import { SourceBadge } from "@/components/common/SourceBadge";
import { fixVerdict, latestAttempt } from "@/lib/verification";
import { formatDuration, formatPercent, formatUsd, timeAgo } from "@/lib/format";
import { useAppState } from "@/state/store";

export function FixTable({
  fixes,
  testById,
  repoById,
  prById,
  showRepo = true,
}: {
  fixes: Fix[];
  testById: Record<string, FlakyTest>;
  repoById: Record<string, Repository>;
  prById: Record<string, PullRequest>;
  showRepo?: boolean;
}) {
  const navigate = useNavigate();
  const qgRequired = useAppState((s) => s.settings.qualityGateRequired);
  return (
    <Table>
      <THead>
        <TR>
          <TH>Fix</TH>
          {showRepo && <TH>Repository</TH>}
          <TH>Root cause</TH>
          <TH>Before → After</TH>
          <TH className="text-right">Attempts</TH>
          <TH>Quality Gate</TH>
          <TH>Verification</TH>
          <TH className="text-right">Cost</TH>
          <TH>Completed</TH>
        </TR>
      </THead>
      <TBody>
        {fixes.map((f) => {
          const t = testById[f.testId];
          const last = latestAttempt(f);
          const pr = f.prId ? prById[f.prId] : null;
          return (
            <TR key={f.id} tabIndex={0} onClick={() => navigate(`/fixes/${f.id}`)} onKeyDown={(e) => e.key === "Enter" && navigate(`/fixes/${f.id}`)} className="cursor-pointer hover:bg-canvas">
              <TD className="max-w-[300px]">
                <div className="truncate font-mono text-[12px] font-medium text-ink">{t?.suite ?? f.testId}</div>
                <div className="mt-0.5 flex items-center gap-2 text-[11px] text-ink-4">
                  <span className="font-mono">{f.id}</span>
                  {pr && <span>· PR #{pr.number}</span>}
                  <SourceBadge source={f.source} compact />
                </div>
              </TD>
              {showRepo && <TD className="whitespace-nowrap text-[12px]">{repoById[f.repoId]?.name}</TD>}
              <TD><RootCauseTag cause={f.rootCause} short /></TD>
              <TD className="whitespace-nowrap text-[12px] tabular">
                <span className="text-bad-ink">{formatPercent(f.before.failures / Math.max(1, f.before.executions))}</span>
                <span className="mx-1.5 text-ink-4">→</span>
                <span className={f.after && f.after.failures === 0 ? "text-ok-ink" : "text-warn-ink"}>{f.after ? formatPercent(f.after.failures / Math.max(1, f.after.executions)) : "—"}</span>
              </TD>
              <TD className="text-right tabular">{f.attempts.length}/{f.maxAttempts}</TD>
              <TD><QualityGateBadge status={last?.sonar?.qualityGate} /></TD>
              <TD><VerdictBadge verdict={fixVerdict(f, { qualityGateRequired: qgRequired })} /></TD>
              <TD className="text-right text-[12px] tabular">{formatUsd(f.attempts.reduce((s, a) => s + a.costUsd, 0))}</TD>
              <TD className="whitespace-nowrap text-xs text-ink-3">{f.completedAt ? timeAgo(f.completedAt) : "—"}<span className="block text-[11px] text-ink-4">{formatDuration(f.totalDurationMs)}</span></TD>
            </TR>
          );
        })}
      </TBody>
    </Table>
  );
}
