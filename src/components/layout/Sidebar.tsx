import { NavLink } from "react-router-dom";
import {
  Activity,
  BarChart3,
  BookOpen,
  Bot,
  FlaskConical,
  FolderGit2,
  Globe,
  GitPullRequest,
  History,
  LayoutDashboard,
  PanelLeftClose,
  PanelLeftOpen,
  ReceiptText,
  Settings,
  ShieldCheck,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { LogoMark } from "./Logo";
import { actions, useAppState } from "@/state/store";
import { Tooltip } from "@/components/ui/tooltip";
import { useData } from "@/state/selectors";

const NAV = [
  { to: "/", label: "Overview", icon: LayoutDashboard, end: true },
  { to: "/repositories", label: "Repositories", icon: FolderGit2 },
  { to: "/tests", label: "Test Intelligence", icon: FlaskConical, countKey: "tests" as const },
  { to: "/agents", label: "AI Agents", icon: Bot, countKey: "running" as const },
  { to: "/fixes", label: "Fix History", icon: ShieldCheck },
  { to: "/pull-requests", label: "Pull Requests", icon: GitPullRequest },
  { to: "/receipts", label: "Proof Receipts", icon: ReceiptText },
  { to: "/executions", label: "Checkpoints", icon: History },
  { to: "/analytics", label: "Analytics", icon: BarChart3 },
  { to: "/settings", label: "Settings", icon: Settings },
];

function Item({ to, label, icon: Icon, end, collapsed, count }: { to: string; label: string; icon: typeof Activity; end?: boolean; collapsed: boolean; count?: number }) {
  const link = (
    <NavLink
      to={to}
      end={end}
      className={({ isActive }) =>
        cn(
          "group flex h-8 items-center gap-2.5 rounded-md px-2.5 text-[13px] font-medium transition-colors",
          isActive ? "bg-surface text-ink shadow-sm ring-1 ring-border" : "text-ink-3 hover:bg-black/[0.035] hover:text-ink",
          collapsed && "justify-center px-0",
        )
      }
    >
      {({ isActive }) => (
        <>
          <Icon className={cn("size-4 shrink-0", isActive ? "text-accent" : "text-ink-4 group-hover:text-ink-3")} />
          {!collapsed && <span className="flex-1 truncate">{label}</span>}
          {!collapsed && count != null && count > 0 && (
            <span className="rounded px-1.5 text-[11px] text-ink-3 tabular">{count}</span>
          )}
        </>
      )}
    </NavLink>
  );
  return collapsed ? <Tooltip content={label} side="right">{link}</Tooltip> : link;
}

export function Sidebar() {
  const collapsed = useAppState((s) => s.prefs.sidebarCollapsed);
  const { tests, executions } = useData({ scoped: false });
  const counts = {
    tests: tests.filter((t) => t.status !== "verified").length,
    running: executions.filter((e) => e.status === "running").length,
  };
  return (
    <aside className={cn("no-print sticky top-0 hidden h-screen shrink-0 flex-col border-r border-border bg-canvas md:flex transition-[width] duration-200", collapsed ? "w-[60px]" : "w-[232px]")}>
      <div className={cn("flex h-14 items-center gap-2.5 px-4", collapsed && "justify-center px-0")}>
        <LogoMark />
        {!collapsed && (
          <div className="leading-tight">
            <div className="text-[14px] font-semibold tracking-[-0.01em] text-ink">FlakeHunter</div>
            <div className="text-[11px] text-ink-4">Every PR comes with proof</div>
          </div>
        )}
      </div>
      <nav className="flex-1 space-y-0.5 overflow-y-auto px-2.5 py-2 scroll-thin">
        {NAV.map((n) => (
          <Item key={n.to} {...n} collapsed={collapsed} count={n.countKey ? counts[n.countKey] : undefined} />
        ))}
      </nav>
      <div className="space-y-0.5 border-t border-border px-2.5 py-2.5">
        <Item to="/docs" label="Documentation" icon={BookOpen} collapsed={collapsed} />
        <Item to="/status" label="System Status" icon={Activity} collapsed={collapsed} />
        <a
          href="/"
          title={collapsed ? "FlakeHunter website" : undefined}
          className={cn("flex h-8 items-center gap-2.5 rounded-md px-2.5 text-[13px] font-medium text-ink-3 transition-colors hover:bg-black/[0.035] hover:text-ink", collapsed && "justify-center px-0")}
        >
          <Globe className="size-4 shrink-0" />
          {!collapsed && <span className="truncate">Website</span>}
        </a>
        <NavLink
          to="/settings#profile"
          className={cn("mt-1 flex items-center gap-2.5 rounded-md px-2 py-1.5 hover:bg-black/[0.035]", collapsed && "justify-center px-0")}
        >
          <span className="grid size-7 shrink-0 place-items-center rounded-full bg-ink text-[11px] font-semibold text-white">DU</span>
          {!collapsed && (
            <span className="min-w-0 leading-tight">
              <span className="block truncate text-[13px] font-medium text-ink">Demo User</span>
              <span className="block truncate text-[11px] text-ink-4">Owner · Demo workspace</span>
            </span>
          )}
        </NavLink>
        <button
          onClick={() => actions.setPrefs({ sidebarCollapsed: !collapsed })}
          className={cn("flex h-7 w-full items-center gap-2 rounded-md px-2.5 text-xs text-ink-4 hover:bg-black/[0.035] hover:text-ink-2", collapsed && "justify-center px-0")}
          aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
        >
          {collapsed ? <PanelLeftOpen className="size-3.5" /> : <><PanelLeftClose className="size-3.5" />Collapse</>}
        </button>
      </div>
    </aside>
  );
}

export const NAV_ITEMS = NAV;
