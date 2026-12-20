import { useEffect, useMemo, useRef, useState } from "react";
import { Download } from "lucide-react";
import type { AgentId, LogEntry } from "@/types";
import { AgentIcon } from "@/components/common/AgentIcon";
import { CopyButton } from "@/components/common/CopyButton";
import { Button } from "@/components/ui/button";
import { formatTime } from "@/lib/format";
import { cn } from "@/lib/utils";

const LEVEL_CLS: Record<LogEntry["level"], string> = {
  info: "text-ink-3",
  success: "text-ok-ink",
  warn: "text-warn-ink",
  error: "text-bad-ink",
};

export function logsAsText(logs: LogEntry[]) {
  return logs.map((l) => `${l.at}  ${l.level.toUpperCase().padEnd(7)} [${l.agent}] ${l.message}`).join("\n");
}

export function downloadText(filename: string, text: string, type = "text/plain") {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([text], { type }));
  a.download = filename;
  a.click();
  URL.revokeObjectURL(a.href);
}

/** Streaming log list. Auto-scrolls while the user is at the bottom. */
export function LogStream({ logs, className, follow = true }: { logs: LogEntry[]; className?: string; follow?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const atBottom = useRef(true);
  useEffect(() => {
    const el = ref.current;
    if (el && follow && atBottom.current) el.scrollTop = el.scrollHeight;
  }, [logs.length, follow]);
  return (
    <div
      ref={ref}
      onScroll={(e) => {
        const el = e.currentTarget;
        atBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 24;
      }}
      className={cn("overflow-y-auto font-mono text-[11.5px] leading-[19px] scroll-thin", className)}
      role="log"
      aria-live="polite"
    >
      {logs.map((l, i) => (
        <div key={i} className="flex gap-2.5 px-3 py-[3px] hover:bg-canvas animate-fade-in">
          <span className="shrink-0 text-ink-4 tabular">{formatTime(l.at)}</span>
          <span className="flex w-[88px] shrink-0 items-center gap-1 text-ink-3">
            <AgentIcon agent={l.agent} className="size-3" />
            {l.agent === "sonarqube" ? "sonar" : l.agent === "orchestrator" ? "orch" : l.agent}
          </span>
          <span className={cn("min-w-0 break-words", LEVEL_CLS[l.level], l.level === "info" && "text-ink-2")}>{l.message}</span>
        </div>
      ))}
      {logs.length === 0 && <div className="px-3 py-6 text-center text-ink-4">No log entries.</div>}
    </div>
  );
}

export function LogPanel({ logs, filename }: { logs: LogEntry[]; filename: string }) {
  const [agent, setAgent] = useState<AgentId | "all" | "orchestrator">("all");
  const [level, setLevel] = useState<LogEntry["level"] | "all">("all");
  const shown = useMemo(() => logs.filter((l) => (agent === "all" || l.agent === agent) && (level === "all" || l.level === level)), [logs, agent, level]);
  const chip = (active: boolean) => cn("h-6 rounded-[5px] px-2 text-[11px] font-medium", active ? "bg-ink text-white" : "text-ink-3 hover:bg-subtle");
  return (
    <div className="flex h-full flex-col">
      <div className="flex flex-wrap items-center gap-1 border-b border-border px-3 py-2">
        {(["all", "scout", "diagnosis", "fixer", "gatekeeper", "sonarqube", "orchestrator"] as const).map((a) => (
          <button key={a} className={chip(agent === a)} onClick={() => setAgent(a)}>{a === "all" ? "All agents" : a}</button>
        ))}
        <span className="mx-1 h-4 w-px bg-border" />
        {(["all", "warn", "error"] as const).map((l) => (
          <button key={l} className={chip(level === l)} onClick={() => setLevel(l)}>{l === "all" ? "All levels" : l}</button>
        ))}
        <div className="ml-auto flex items-center gap-1">
          <CopyButton value={logsAsText(shown)} toastLabel="Logs copied" aria-label="Copy logs" />
          <Button size="icon-sm" variant="ghost" aria-label="Download logs" onClick={() => downloadText(filename, logsAsText(logs))}><Download /></Button>
        </div>
      </div>
      <LogStream logs={shown} className="flex-1 py-1.5" />
    </div>
  );
}
