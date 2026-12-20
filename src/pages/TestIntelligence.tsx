import { useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { Download, FlaskConical, Search, X } from "lucide-react";
import type { RootCause, Severity, TestStatus } from "@/types";
import { PageHeader } from "@/components/common/PageHeader";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/common/EmptyState";
import { ROOT_CAUSE_ICON } from "@/components/common/RootCauseTag";
import { TestTable } from "@/features/tests/TestTable";
import { useData } from "@/state/selectors";
import { actions, useAppState } from "@/state/store";
import { ROOT_CAUSES, ROOT_CAUSE_ORDER, SEVERITY_META, TEST_STATUS_META } from "@/lib/domain";
import { cn } from "@/lib/utils";

export default function TestIntelligence() {
  const { tests, repoById } = useData();
  const sort = useAppState((s) => s.prefs.testTableSort);
  const [params, setParams] = useSearchParams();
  const [q, setQ] = useState(params.get("q") ?? "");
  const cause = (params.get("cause") ?? "all") as RootCause | "all";
  const severity = (params.get("severity") ?? "all") as Severity | "all";
  const status = (params.get("status") ?? "all") as TestStatus | "all" | "open";

  const setParam = (k: string, v: string) => {
    const next = new URLSearchParams(params);
    if (v === "all" || !v) next.delete(k);
    else next.set(k, v);
    setParams(next, { replace: true });
  };

  const filtered = useMemo(
    () =>
      tests.filter((t) => {
        if (q && !`${t.name} ${t.errorSignature}`.toLowerCase().includes(q.toLowerCase())) return false;
        if (cause !== "all" && t.rootCause !== cause) return false;
        if (severity !== "all" && t.severity !== severity) return false;
        if (status === "open" && (t.status === "verified" || t.status === "quarantined")) return false;
        if (status !== "all" && status !== "open" && t.status !== status) return false;
        return true;
      }),
    [tests, q, cause, severity, status],
  );

  const counts = useMemo(() => {
    const c: Partial<Record<RootCause, number>> = {};
    tests.forEach((t) => (c[t.rootCause] = (c[t.rootCause] ?? 0) + 1));
    return c;
  }, [tests]);

  const anyFilter = q || cause !== "all" || severity !== "all" || status !== "all";

  const exportCsv = () => {
    const head = ["test", "repository", "failure_rate", "executions", "failures", "root_cause", "severity", "status", "last_detected", "source"];
    const lines = filtered.map((t) => [t.name, repoById[t.repoId]?.fullName, (t.failures / t.executions).toFixed(4), t.executions, t.failures, t.rootCause, t.severity, t.status, t.lastDetectedAt, t.source].map((x) => `"${String(x).replace(/"/g, '""')}"`).join(","));
    const blob = new Blob([[head.join(","), ...lines].join("\n")], { type: "text/csv" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "flakehunter-flaky-tests.csv";
    a.click();
    URL.revokeObjectURL(a.href);
  };

  return (
    <>
      <PageHeader
        title="Test Intelligence"
        description="Every intermittently failing test, with its diagnosed root cause, evidence and repair status."
        actions={<Button onClick={exportCsv} disabled={!filtered.length}><Download /> Export CSV</Button>}
      />

      <div className="mb-4 grid grid-cols-2 gap-2 sm:grid-cols-4 xl:grid-cols-7">
        {ROOT_CAUSE_ORDER.map((rc) => {
          const Icon = ROOT_CAUSE_ICON[rc];
          const active = cause === rc;
          return (
            <button
              key={rc}
              onClick={() => setParam("cause", active ? "all" : rc)}
              aria-pressed={active}
              className={cn(
                "flex flex-col items-start rounded-lg border px-3 py-2.5 text-left transition-colors",
                active ? "border-accent/50 bg-accent-soft" : "border-border bg-surface hover:border-border-strong",
              )}
            >
              <Icon className={cn("size-3.5", active ? "text-accent" : "text-ink-3")} />
              <span className="mt-1.5 text-[12px] font-medium leading-tight text-ink">{ROOT_CAUSES[rc].label}</span>
              <span className="text-[11px] text-ink-4 tabular">{counts[rc] ?? 0} tests</span>
            </button>
          );
        })}
      </div>

      <Card>
        <div className="flex flex-wrap items-center gap-2 border-b border-border px-3 py-2.5">
          <div className="relative min-w-[220px] flex-1 sm:max-w-xs">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-ink-4" />
            <Input
              placeholder="Search test name or error"
              value={q}
              onChange={(e) => {
                setQ(e.target.value);
                setParam("q", e.target.value);
              }}
              className="pl-8"
            />
          </div>
          <Select ariaLabel="Root cause" value={cause} onValueChange={(v) => setParam("cause", v)} className="w-[190px]" options={[{ value: "all", label: "All root causes" }, ...ROOT_CAUSE_ORDER.map((r) => ({ value: r, label: ROOT_CAUSES[r].label }))]} />
          <Select ariaLabel="Severity" value={severity} onValueChange={(v) => setParam("severity", v)} className="w-[140px]" options={[{ value: "all", label: "All severities" }, ...(Object.keys(SEVERITY_META) as Severity[]).map((s) => ({ value: s, label: SEVERITY_META[s].label }))]} />
          <Select ariaLabel="Status" value={status} onValueChange={(v) => setParam("status", v)} className="w-[170px]" options={[{ value: "all", label: "All statuses" }, { value: "open", label: "Unresolved" }, ...(Object.keys(TEST_STATUS_META) as TestStatus[]).map((s) => ({ value: s, label: TEST_STATUS_META[s].label }))]} />
          {anyFilter && (
            <Button size="sm" variant="ghost" onClick={() => { setQ(""); setParams({}, { replace: true }); }}>
              <X /> Clear
            </Button>
          )}
          <span className="ml-auto text-xs text-ink-3 tabular">{filtered.length} of {tests.length} tests</span>
        </div>
        {filtered.length ? (
          <TestTable tests={filtered} repoById={repoById} sort={sort} onSort={(s) => actions.setPrefs({ testTableSort: s })} />
        ) : (
          <EmptyState
            icon={FlaskConical}
            title={tests.length ? "No tests match these filters" : "No flaky tests detected"}
            description={tests.length ? "Adjust the search or filters." : "Scan a repository to detect intermittent failures."}
            action={tests.length ? <Button onClick={() => { setQ(""); setParams({}, { replace: true }); }}>Clear filters</Button> : undefined}
          />
        )}
      </Card>
    </>
  );
}
