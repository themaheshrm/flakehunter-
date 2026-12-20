import { useNavigate } from "react-router-dom";
import { ArrowDown, ArrowUp, ChevronsUpDown } from "lucide-react";
import type { FlakyTest, Repository } from "@/types";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { FlakeRate } from "@/components/common/FlakeRate";
import { RootCauseTag } from "@/components/common/RootCauseTag";
import { SeverityBadge, TestStatusBadge } from "@/components/common/StatusBadges";
import { SEVERITY_META } from "@/lib/domain";
import { formatNumber, timeAgo } from "@/lib/format";
import { cn } from "@/lib/utils";

export type SortKey = "name" | "repo" | "failureRate" | "executions" | "rootCause" | "severity" | "status" | "lastDetected";
export interface Sort {
  key: SortKey | string;
  dir: "asc" | "desc";
}

export function sortTests(tests: FlakyTest[], sort: Sort, repoById: Record<string, Repository>) {
  const val = (t: FlakyTest): string | number => {
    switch (sort.key) {
      case "name": return t.suite.toLowerCase();
      case "repo": return repoById[t.repoId]?.name ?? "";
      case "executions": return t.executions;
      case "rootCause": return t.rootCause;
      case "severity": return SEVERITY_META[t.severity].rank;
      case "status": return t.status;
      case "lastDetected": return t.lastDetectedAt;
      default: return t.failures / t.executions;
    }
  };
  return [...tests].sort((a, b) => {
    const x = val(a);
    const y = val(b);
    const c = x < y ? -1 : x > y ? 1 : 0;
    return sort.dir === "asc" ? c : -c;
  });
}

function SortHead({ label, k, sort, onSort, className }: { label: string; k: SortKey; sort: Sort; onSort: (s: Sort) => void; className?: string }) {
  const active = sort.key === k;
  const Icon = !active ? ChevronsUpDown : sort.dir === "asc" ? ArrowUp : ArrowDown;
  return (
    <TH className={className} aria-sort={active ? (sort.dir === "asc" ? "ascending" : "descending") : "none"}>
      <button
        onClick={() => onSort({ key: k, dir: active && sort.dir === "desc" ? "asc" : "desc" })}
        className={cn("inline-flex items-center gap-1 uppercase tracking-wide hover:text-ink", active && "text-ink")}
      >
        {label}
        <Icon className="size-3" />
      </button>
    </TH>
  );
}

export function TestTable({
  tests,
  repoById,
  sort,
  onSort,
  showRepo = true,
}: {
  tests: FlakyTest[];
  repoById: Record<string, Repository>;
  sort: Sort;
  onSort: (s: Sort) => void;
  showRepo?: boolean;
}) {
  const navigate = useNavigate();
  const rows = sortTests(tests, sort, repoById);
  return (
    <Table>
      <THead>
        <TR>
          <SortHead label="Test" k="name" sort={sort} onSort={onSort} />
          {showRepo && <SortHead label="Repository" k="repo" sort={sort} onSort={onSort} />}
          <SortHead label="Failure rate" k="failureRate" sort={sort} onSort={onSort} />
          <SortHead label="Executions" k="executions" sort={sort} onSort={onSort} className="text-right" />
          <SortHead label="Root cause" k="rootCause" sort={sort} onSort={onSort} />
          <SortHead label="Severity" k="severity" sort={sort} onSort={onSort} />
          <SortHead label="Status" k="status" sort={sort} onSort={onSort} />
          <SortHead label="Last detected" k="lastDetected" sort={sort} onSort={onSort} />
        </TR>
      </THead>
      <TBody>
        {rows.map((t) => (
          <TR
            key={t.id}
            tabIndex={0}
            onClick={() => navigate(`/tests/${t.id}`)}
            onKeyDown={(e) => e.key === "Enter" && navigate(`/tests/${t.id}`)}
            className="cursor-pointer hover:bg-canvas focus-visible:bg-canvas focus-visible:outline-none"
          >
            <TD className="max-w-[360px]">
              <div className="truncate font-mono text-[12px] font-medium text-ink" title={t.name}>{t.suite}</div>
              <div className="truncate font-mono text-[11px] text-ink-4">{t.file}</div>
            </TD>
            {showRepo && <TD className="whitespace-nowrap text-[12px]">{repoById[t.repoId]?.name}</TD>}
            <TD><FlakeRate executions={t.executions} failures={t.failures} /></TD>
            <TD className="text-right text-[12px] tabular">
              {formatNumber(t.executions)}
              <span className="block text-[11px] text-ink-4">{t.failures} failed</span>
            </TD>
            <TD><RootCauseTag cause={t.rootCause} /></TD>
            <TD><SeverityBadge severity={t.severity} /></TD>
            <TD><TestStatusBadge status={t.status} /></TD>
            <TD className="whitespace-nowrap text-xs text-ink-3">{timeAgo(t.lastDetectedAt)}</TD>
          </TR>
        ))}
      </TBody>
    </Table>
  );
}
