import { Link, useNavigate } from "react-router-dom";
import { Bell, BookOpen, Check, FlaskConical, FolderGit2, LogOut, Menu, Play, RotateCcw, Settings, User } from "lucide-react";
import { toast } from "sonner";
import { actions, useAppState } from "@/state/store";
import { useData } from "@/state/selectors";
import { Select } from "@/components/ui/select";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Switch } from "@/components/ui/switch";
import { Button } from "@/components/ui/button";
import { CommandSearch } from "./CommandSearch";
import { timeAgo } from "@/lib/format";
import { cn } from "@/lib/utils";
import { useNewAnalysis } from "@/features/analysis/NewAnalysisDialog";
import { currentStep, progressOf } from "@/state/engine";
import { STAGE_LABEL } from "@/lib/domain";

function AgentStatusPill() {
  const { executions, testById } = useData({ scoped: false });
  const navigate = useNavigate();
  const running = executions.filter((e) => e.status === "running");
  const interrupted = executions.filter((e) => e.status === "interrupted" || e.status === "paused");
  if (!running.length) {
    return (
      <button onClick={() => navigate("/agents")} className="hidden h-8 items-center gap-2 rounded-md border border-border bg-surface px-2.5 text-xs text-ink-3 shadow-xs hover:border-border-strong lg:flex">
        <span className={cn("size-1.5 rounded-full", interrupted.length ? "bg-warn" : "bg-ink-4")} />
        {interrupted.length ? `${interrupted.length} awaiting resume` : "Agents idle"}
      </button>
    );
  }
  const e = running[0];
  const step = currentStep(e);
  return (
    <button onClick={() => navigate(`/agents?run=${e.id}`)} className="hidden h-8 items-center gap-2 rounded-md border border-accent/25 bg-accent-soft px-2.5 text-xs text-accent-ink lg:flex">
      <span className="size-1.5 rounded-full bg-accent animate-pulse-dot" />
      <span className="font-medium">{step ? STAGE_LABEL[step.stage] : "Running"}</span>
      <span className="max-w-[140px] truncate text-accent-ink/70">{testById[e.testId]?.suite}</span>
      <span className="tabular text-accent-ink/80">{Math.round(progressOf(e) * 100)}%</span>
      {running.length > 1 && <span className="rounded bg-accent/15 px-1">+{running.length - 1}</span>}
    </button>
  );
}

function Notifications() {
  const notifications = useAppState((s) => s.notifications);
  const unread = notifications.filter((n) => !n.read).length;
  const navigate = useNavigate();
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button variant="ghost" size="icon" aria-label={`Notifications${unread ? ` (${unread} unread)` : ""}`} className="relative">
          <Bell className="size-4" />
          {unread > 0 && <span className="absolute right-1.5 top-1.5 size-2 rounded-full border-2 border-canvas bg-accent" />}
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-[360px] p-0">
        <div className="flex items-center justify-between border-b border-border px-3.5 py-2.5">
          <span className="text-[13px] font-semibold">Notifications</span>
          <Button size="sm" variant="ghost" disabled={!unread} onClick={() => actions.markAllNotificationsRead()}>
            <Check /> Mark all read
          </Button>
        </div>
        <div className="max-h-[380px] overflow-y-auto scroll-thin">
          {notifications.length === 0 && <div className="px-4 py-10 text-center text-[13px] text-ink-3">You’re all caught up.</div>}
          {notifications.map((n) => (
            <button
              key={n.id}
              onClick={() => {
                actions.markNotificationRead(n.id);
                if (n.href) navigate(n.href);
              }}
              className="flex w-full gap-3 border-b border-border px-3.5 py-3 text-left last:border-0 hover:bg-canvas"
            >
              <span className={cn("mt-1.5 size-1.5 shrink-0 rounded-full", !n.read ? { ok: "bg-ok", warn: "bg-warn", bad: "bg-bad", accent: "bg-accent", neutral: "bg-ink-3" }[n.tone] : "bg-transparent")} />
              <span className="min-w-0 flex-1">
                <span className={cn("block text-[13px]", n.read ? "text-ink-2" : "font-medium text-ink")}>{n.title}</span>
                <span className="mt-0.5 block text-xs text-ink-3">{n.detail}</span>
                <span className="mt-1 block text-[11px] text-ink-4">{timeAgo(n.at)}</span>
              </span>
            </button>
          ))}
        </div>
      </PopoverContent>
    </Popover>
  );
}

function UserMenu() {
  const demoMode = useAppState((s) => s.prefs.demoMode);
  const navigate = useNavigate();
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button aria-label="User menu" className="grid size-8 place-items-center rounded-full bg-ink text-[11px] font-semibold text-white ring-offset-2 hover:ring-2 hover:ring-border">
          DU
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-60">
        <DropdownMenuLabel>Demo workspace</DropdownMenuLabel>
        <DropdownMenuItem onSelect={() => navigate("/settings#profile")}><User />Profile</DropdownMenuItem>
        <DropdownMenuItem onSelect={() => navigate("/settings")}><Settings />Settings</DropdownMenuItem>
        <DropdownMenuItem onSelect={() => navigate("/docs")}><BookOpen />Documentation</DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={(e) => { e.preventDefault(); actions.setPrefs({ demoMode: !demoMode }); }}>
          <FlaskConical />
          <span className="flex-1">Demo mode</span>
          <Switch checked={demoMode} tabIndex={-1} className="pointer-events-none" />
        </DropdownMenuItem>
        <DropdownMenuItem
          onSelect={() => {
            actions.resetDemo();
            toast.success("Demo data reset", { description: "Sample data regenerated. Connected repositories were kept." });
          }}
        >
          <RotateCcw />Reset demo data
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={() => toast("Authentication is not configured", { description: "This build runs as a local demo workspace with no sign-in." })}>
          <LogOut />Sign out
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function Topbar({ onMenu }: { onMenu: () => void }) {
  const { allRepos, demoMode, activeRepoId } = useData({ scoped: false });
  const open = useNewAnalysis();
  return (
    <header className="no-print sticky top-0 z-30 flex h-14 items-center gap-3 border-b border-border bg-canvas/85 px-4 backdrop-blur-md md:px-6">
      <Button variant="ghost" size="icon" className="md:hidden" onClick={onMenu} aria-label="Open navigation">
        <Menu className="size-4" />
      </Button>
      <Select
        ariaLabel="Current repository"
        value={allRepos.some((r) => r.id === activeRepoId) ? activeRepoId : "all"}
        onValueChange={(v) => actions.setActiveRepo(v)}
        className="w-[210px] shrink-0"
        prefix={<FolderGit2 className="size-3.5 text-ink-3" />}
        options={[{ value: "all", label: "All repositories" }, ...allRepos.map((r) => ({ value: r.id, label: r.name }))]}
      />
      <div className="hidden flex-1 sm:block">
        <CommandSearch />
      </div>
      <div className="ml-auto flex items-center gap-1.5">
        {demoMode && (
          <Link to="/settings#demo" className="hidden items-center gap-1.5 rounded-md border border-warn/30 bg-warn-soft px-2 py-1 text-[11px] font-semibold tracking-wide text-warn-ink xl:flex">
            <FlaskConical className="size-3" /> DEMO MODE
          </Link>
        )}
        <AgentStatusPill />
        <Notifications />
        <Button variant="primary" size="md" onClick={() => open()} className="hidden sm:inline-flex">
          <Play className="fill-current" /> Start New Analysis
        </Button>
        <UserMenu />
      </div>
    </header>
  );
}
