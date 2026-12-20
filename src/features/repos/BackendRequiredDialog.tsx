import { Link } from "react-router-dom";
import { Server } from "lucide-react";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { useBackendHealth } from "@/features/system/useBackendHealth";

/** Explains, honestly, why an action that needs real infrastructure cannot run in the browser. */
export function BackendRequiredDialog({ open, onOpenChange, action, repoName }: { open: boolean; onOpenChange: (o: boolean) => void; action: string; repoName?: string }) {
  const health = useBackendHealth();
  const online = health.isSuccess;
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{action} needs the FlakeHunter backend</DialogTitle>
          <DialogDescription>
            {repoName ? <span className="font-mono">{repoName}</span> : "This repository"} is connected with read-only public metadata. Executing its test suite happens on a sandboxed runner managed by the backend.
          </DialogDescription>
        </DialogHeader>
        <DialogBody className="space-y-3 text-[13px]">
          <div className="flex items-center gap-2 rounded-md border border-border px-3 py-2">
            <Server className="size-4 text-ink-3" />
            <span className="flex-1">Backend API</span>
            <span className={online ? "text-ok-ink" : "text-bad-ink"}>{health.isLoading ? "Checking…" : online ? "Online" : "Offline"}</span>
          </div>
          {online && !health.data.runner.available && <p className="text-xs text-ink-3">The backend is reachable but no test runner is registered.</p>}
          <ol className="list-decimal space-y-1 pl-5 text-xs text-ink-3">
            <li>Start the API: <code className="font-mono text-ink-2">uvicorn app.main:app --reload</code> in <code className="font-mono">backend/</code></li>
            <li>Configure <code className="font-mono">GITHUB_APP_ID</code>, <code className="font-mono">SONAR_HOST_URL</code>, <code className="font-mono">SONAR_TOKEN</code> and a model API key in <code className="font-mono">backend/.env</code></li>
            <li>Register a runner. The UI will then switch this action from simulated to live.</li>
          </ol>
          <p className="text-xs text-ink-3">Meanwhile, the demo repositories show the complete workflow with a scripted simulation.</p>
        </DialogBody>
        <DialogFooter>
          <Button variant="ghost" asChild><Link to="/docs#backend" onClick={() => onOpenChange(false)}>Read setup guide</Link></Button>
          <Button variant="primary" onClick={() => onOpenChange(false)}>Got it</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
