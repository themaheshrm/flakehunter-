import { useQuery } from "@tanstack/react-query";
import { CheckCircle2, CircleDashed, Loader2, RefreshCw, XCircle } from "lucide-react";
import type { ReactNode } from "react";
import { PageHeader } from "@/components/common/PageHeader";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { useBackendHealth } from "@/features/system/useBackendHealth";
import { useAppState, STORAGE_KEY } from "@/state/store";
import { formatDateTime } from "@/lib/format";
import { cn } from "@/lib/utils";

type State = "ok" | "down" | "unknown" | "checking";

function Row({ name, detail, state, note }: { name: string; detail: ReactNode; state: State; note?: string }) {
  const map = {
    ok: { icon: CheckCircle2, cls: "text-ok", label: "Operational" },
    down: { icon: XCircle, cls: "text-bad", label: "Unavailable" },
    unknown: { icon: CircleDashed, cls: "text-ink-4", label: "Not configured" },
    checking: { icon: Loader2, cls: "text-ink-3 animate-spin", label: "Checking" },
  }[state];
  return (
    <li className="flex flex-wrap items-center gap-3 px-4 py-3">
      <map.icon className={cn("size-4 shrink-0", map.cls)} />
      <div className="min-w-0 flex-1">
        <div className="text-[13px] font-medium text-ink">{name}</div>
        <div className="text-xs text-ink-3">{detail}</div>
      </div>
      {note && <span className="text-[11px] text-ink-4">{note}</span>}
      <span className={cn("text-xs font-medium", state === "ok" ? "text-ok-ink" : state === "down" ? "text-bad-ink" : "text-ink-3")}>{map.label}</span>
    </li>
  );
}

function storageCheck() {
  try {
    const k = "flakehunter:probe";
    localStorage.setItem(k, String(Date.now()));
    const ok = localStorage.getItem(k) != null;
    localStorage.removeItem(k);
    const size = (localStorage.getItem(STORAGE_KEY) ?? "").length;
    return { ok, size };
  } catch {
    return { ok: false, size: 0 };
  }
}

export default function SystemStatus() {
  const health = useBackendHealth();
  const running = useAppState((s) => s.executions.filter((e) => e.status === "running").length);
  const gh = useQuery({
    queryKey: ["github", "rate_limit"],
    queryFn: async () => {
      const r = await fetch("https://api.github.com/rate_limit", { headers: { Accept: "application/vnd.github+json" } });
      if (!r.ok) throw new Error(String(r.status));
      return (await r.json()) as { resources: { core: { remaining: number; limit: number; reset: number } } };
    },
    retry: false,
  });
  const st = storageCheck();
  const backendState: State = health.isLoading ? "checking" : health.isSuccess ? "ok" : "down";
  const viaBackend = (configured: boolean | undefined): State => (health.isLoading ? "checking" : !health.isSuccess ? "unknown" : configured ? "ok" : "unknown");

  return (
    <>
      <PageHeader
        title="System Status"
        description="Live checks of every component this workspace depends on."
        actions={<Button onClick={() => { health.refetch(); gh.refetch(); }}><RefreshCw className={health.isFetching || gh.isFetching ? "animate-spin" : ""} /> Re-check</Button>}
      />
      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <div className="border-b border-border px-4 py-3 text-[13px] font-semibold">Browser workspace</div>
          <ul className="divide-y divide-border">
            <Row name="Web application" detail="React app served by Vite" state="ok" />
            <Row name="Local persistence" detail={`localStorage read/write probe · ${(st.size / 1024).toFixed(1)} KB stored`} state={st.ok ? "ok" : "down"} />
            <Row name="Simulation engine" detail={`${running} run${running === 1 ? "" : "s"} in progress · scripted agents`} state="ok" />
            <Row
              name="GitHub public API"
              detail={gh.isSuccess ? `Unauthenticated quota ${gh.data.resources.core.remaining}/${gh.data.resources.core.limit}, resets ${formatDateTime(new Date(gh.data.resources.core.reset * 1000).toISOString())}` : gh.isError ? "Unreachable from this browser" : "Checking…"}
              state={gh.isLoading ? "checking" : gh.isSuccess ? "ok" : "down"}
              note="used for repository lookup"
            />
          </ul>
        </Card>
        <Card>
          <div className="border-b border-border px-4 py-3 text-[13px] font-semibold">Backend services</div>
          <ul className="divide-y divide-border">
            <Row name="FlakeHunter API (FastAPI)" detail={health.isSuccess ? `v${health.data.version} at /api` : "Not reachable at /api. Start it from backend/ (see Documentation)"} state={backendState} />
            <Row name="Database" detail={health.data ? `${health.data.database.driver}` : "Reported by backend"} state={viaBackend(health.data?.database.connected)} />
            <Row name="Test runner" detail="Executes suites in isolated sandboxes" state={viaBackend(health.data?.runner.available)} />
            <Row name="GitHub App" detail="Branches, commits, pull requests" state={viaBackend(health.data?.integrations.github.configured)} />
            <Row name="SonarQube" detail={health.data?.integrations.sonarqube.url ?? "Quality Gate analysis"} state={viaBackend(health.data?.integrations.sonarqube.configured)} />
            <Row name="AI model API" detail={health.data?.integrations.ai_model.model ?? "Diagnosis and patch generation"} state={viaBackend(health.data?.integrations.ai_model.configured)} />
          </ul>
        </Card>
      </div>
      <p className="mt-4 text-xs text-ink-4">“Not configured” means the backend is offline or has not reported the service. FlakeHunter never reports an integration as working without a live check.</p>
    </>
  );
}
