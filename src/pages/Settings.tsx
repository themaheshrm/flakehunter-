import { useEffect, useState, type ReactNode } from "react";
import { useLocation } from "react-router-dom";
import { Download, FlaskConical, KeyRound, RotateCcw, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { PageHeader } from "@/components/common/PageHeader";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Select } from "@/components/ui/select";
import { Badge } from "@/components/ui/badge";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { actions, clearPersistedState, getState, STORAGE_KEY, useAppState } from "@/state/store";
import { useBackendHealth } from "@/features/system/useBackendHealth";
import { downloadText } from "@/features/agents/LogViewer";

function Section({ id, title, description, children }: { id: string; title: string; description: string; children: ReactNode }) {
  return (
    <Card id={id} className="scroll-mt-20">
      <div className="grid gap-4 p-5 md:grid-cols-[260px_1fr]">
        <div>
          <h2 className="text-[14px] font-semibold text-ink">{title}</h2>
          <p className="mt-1 text-xs text-ink-3">{description}</p>
        </div>
        <div className="space-y-4">{children}</div>
      </div>
    </Card>
  );
}

function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div className="min-w-0">
        <div className="text-[13px] font-medium text-ink">{label}</div>
        {hint && <div className="text-xs text-ink-3">{hint}</div>}
      </div>
      <div className="shrink-0">{children}</div>
    </div>
  );
}

function NumberInput({ value, min, max, step = 1, onCommit, width = "w-24" }: { value: number; min: number; max: number; step?: number; onCommit: (n: number) => void; width?: string }) {
  const [v, setV] = useState(String(value));
  const [prev, setPrev] = useState(value);
  if (prev !== value) {
    setPrev(value);
    setV(String(value));
  }
  const commit = () => {
    const n = Number(v);
    if (!Number.isFinite(n) || n < min || n > max) {
      toast.error(`Enter a value between ${min} and ${max}`);
      setV(String(value));
      return;
    }
    if (n !== value) {
      onCommit(n);
      toast.success("Setting saved");
    }
  };
  return <Input type="number" min={min} max={max} step={step} value={v} onChange={(e) => setV(e.target.value)} onBlur={commit} onKeyDown={(e) => e.key === "Enter" && commit()} className={`${width} text-right tabular`} />;
}

export default function Settings() {
  const settings = useAppState((s) => s.settings);
  const demoMode = useAppState((s) => s.prefs.demoMode);
  const health = useBackendHealth();
  const { hash } = useLocation();
  const [confirmClear, setConfirmClear] = useState(false);

  useEffect(() => {
    if (hash) document.getElementById(hash.slice(1))?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, [hash]);

  const integ = health.data?.integrations;
  const integrationRows: [string, boolean | undefined, string][] = [
    ["GitHub App", integ?.github.configured, "GITHUB_APP_ID, GITHUB_APP_PRIVATE_KEY"],
    ["SonarQube", integ?.sonarqube.configured, "SONAR_HOST_URL, SONAR_TOKEN"],
    ["AI model API", integ?.ai_model.configured, "MODEL_API_KEY, MODEL_NAME"],
    ["PostgreSQL", health.data?.database.connected, "DATABASE_URL"],
  ];

  return (
    <>
      <PageHeader title="Settings" description="Workspace preferences, agent policy and integrations. Preferences are stored in this browser." />
      <div className="space-y-4">
        <Section id="profile" title="Profile" description="This build runs as a local demo workspace without authentication.">
          <Field label="Name" hint="Shown in the sidebar"><span className="text-[13px] text-ink">Demo User</span></Field>
          <Field label="Role"><Badge tone="neutral">Owner</Badge></Field>
          <Field label="Authentication" hint="SSO / GitHub OAuth is handled by the backend in a deployed workspace"><Badge tone="outline">Not configured</Badge></Field>
        </Section>

        <Section id="demo" title="Demo mode" description="Preloaded sample repositories, tests, fixes and receipts. All of it is labelled DEMO DATA.">
          <Field label="Show demo data" hint={demoMode ? "Demo records are visible everywhere" : "Only live records (connected repositories) are shown"}>
            <Switch checked={demoMode} onCheckedChange={(v) => { actions.setPrefs({ demoMode: v }); toast(v ? "Demo Mode on" : "Demo Mode off"); }} aria-label="Demo mode" />
          </Field>
          <Field label="Reset demo scenario" hint="Regenerates sample data and clears simulated runs. Connected repositories are kept.">
            <Button onClick={() => { actions.resetDemo(); toast.success("Demo data reset"); }}><RotateCcw /> Reset</Button>
          </Field>
          <Field label="Simulation speed" hint="How fast simulated agents advance">
            <Select ariaLabel="Simulation speed" value={String(settings.simulationSpeed)} onValueChange={(v) => actions.updateSettings({ simulationSpeed: Number(v) as 1 | 2 | 4 })} className="w-28" options={[{ value: "1", label: "1×" }, { value: "2", label: "2×" }, { value: "4", label: "4×" }]} />
          </Field>
        </Section>

        <Section id="policy" title="Agent policy" description="Rules the Gatekeeper enforces. Changes apply to new runs.">
          <Field label="Maximum repair attempts" hint="After this many failures the test is marked NEEDS HUMAN REVIEW">
            <NumberInput value={settings.maxAttempts} min={1} max={5} onCommit={(n) => actions.updateSettings({ maxAttempts: n })} />
          </Field>
          <Field label="Baseline executions" hint="Scout runs before diagnosis">
            <NumberInput value={settings.baselineRuns} min={20} max={500} step={10} onCommit={(n) => actions.updateSettings({ baselineRuns: n })} />
          </Field>
          <Field label="Validation executions" hint="Post-fix runs that must all pass">
            <NumberInput value={settings.minValidationRuns} min={20} max={500} step={10} onCommit={(n) => actions.updateSettings({ minValidationRuns: n })} />
          </Field>
          <Field label="Require SonarQube Quality Gate" hint={settings.qualityGateRequired ? "Fixes are VERIFIED only when the gate passes" : "Warning: fixes can be VERIFIED without quality analysis"}>
            <Switch checked={settings.qualityGateRequired} onCheckedChange={(v) => actions.updateSettings({ qualityGateRequired: v })} aria-label="Require quality gate" />
          </Field>
          <Field label="Open pull requests automatically" hint="Off: verified fixes create draft PRs">
            <Switch checked={settings.autoOpenPr} onCheckedChange={(v) => actions.updateSettings({ autoOpenPr: v })} aria-label="Auto open PRs" />
          </Field>
        </Section>

        <Section id="cost" title="Model & cost" description="Used for cost reporting on receipts and analytics.">
          <Field label="Model" hint="Recorded on new fixes. Live calls use the backend's MODEL_NAME">
            <Input value={settings.model} onChange={(e) => actions.updateSettings({ model: e.target.value })} className="w-56 font-mono text-[12px]" />
          </Field>
          <Field label="USD → INR rate" hint="Conversion shown next to USD costs">
            <NumberInput value={settings.usdToInr} min={1} max={500} step={0.1} onCommit={(n) => actions.updateSettings({ usdToInr: n })} width="w-28" />
          </Field>
        </Section>

        <Section id="integrations" title="Integrations" description="Credentials live only in the backend environment. They are never entered or stored in the browser.">
          <div className="flex items-center justify-between rounded-md border border-border px-3 py-2 text-[13px]">
            <span>Backend API</span>
            <Badge tone={health.isSuccess ? "ok" : "neutral"}>{health.isLoading ? "Checking…" : health.isSuccess ? `Online · v${health.data.version}` : "Offline"}</Badge>
          </div>
          <ul className="space-y-1.5">
            {integrationRows.map(([name, ok, env]) => (
              <li key={name} className="flex flex-wrap items-center gap-3 rounded-md border border-border px-3 py-2">
                <KeyRound className="size-3.5 text-ink-4" />
                <span className="text-[13px] font-medium text-ink">{name}</span>
                <code className="font-mono text-[11px] text-ink-4">{env}</code>
                <Badge className="ml-auto" tone={ok ? "ok" : "neutral"}>{!health.isSuccess ? "Unknown (backend offline)" : ok ? "Configured" : "Not configured"}</Badge>
              </li>
            ))}
          </ul>
        </Section>

        <Section id="data" title="Data" description="Everything in this workspace lives in your browser's local storage.">
          <Field label="Export workspace" hint="Download all repositories, tests, fixes, executions and checkpoints as JSON">
            <Button onClick={() => downloadText("flakehunter-workspace.json", JSON.stringify(getState(), null, 2), "application/json")}><Download /> Export</Button>
          </Field>
          <Field label="Clear local data" hint="Removes all local state, including connected repositories, and reloads">
            <Button variant="danger" onClick={() => setConfirmClear(true)}><Trash2 /> Clear</Button>
          </Field>
          <p className="flex items-center gap-1.5 text-[11px] text-ink-4"><FlaskConical className="size-3" /> Storage key: <code className="font-mono">{STORAGE_KEY}</code></p>
        </Section>
      </div>

      <Dialog open={confirmClear} onOpenChange={setConfirmClear}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Clear all local data?</DialogTitle>
            <DialogDescription>This deletes connected repositories, simulated runs and preferences from this browser. Demo data is regenerated on reload.</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setConfirmClear(false)}>Cancel</Button>
            <Button
              variant="danger"
              onClick={() => {
                clearPersistedState();
                window.location.reload();
              }}
            >
              <Trash2 /> Clear and reload
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
