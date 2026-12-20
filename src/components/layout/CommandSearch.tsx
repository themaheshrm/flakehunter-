import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { CornerDownLeft, FlaskConical, FolderGit2, GitPullRequest, Search, ShieldCheck, type LucideIcon } from "lucide-react";
import { useData } from "@/state/selectors";
import { NAV_ITEMS } from "./Sidebar";
import { cn } from "@/lib/utils";

interface Result {
  id: string;
  group: string;
  label: string;
  hint?: string;
  href: string;
  icon: LucideIcon;
}

export function CommandSearch() {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [cursor, setCursor] = useState(0);
  const navigate = useNavigate();
  const { allRepos, tests, fixes, prs, testById, repoById } = useData({ scoped: false });
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setOpen((o) => !o);
      } else if (e.key === "/" && !(e.target as HTMLElement).closest("input,textarea,[contenteditable]")) {
        e.preventDefault();
        setOpen(true);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const results = useMemo<Result[]>(() => {
    const term = q.trim().toLowerCase();
    const match = (...s: (string | undefined)[]) => !term || s.some((x) => x?.toLowerCase().includes(term));
    const out: Result[] = [];
    NAV_ITEMS.filter((n) => match(n.label)).forEach((n) => out.push({ id: `nav${n.to}`, group: "Pages", label: n.label, href: n.to, icon: n.icon }));
    tests.filter((t) => match(t.name, t.errorSignature, t.rootCause)).slice(0, 8).forEach((t) => out.push({ id: t.id, group: "Flaky tests", label: t.suite, hint: `${repoById[t.repoId]?.name} · ${t.file}`, href: `/tests/${t.id}`, icon: FlaskConical }));
    allRepos.filter((r) => match(r.fullName, r.language)).slice(0, 5).forEach((r) => out.push({ id: r.id, group: "Repositories", label: r.fullName, hint: r.language, href: `/repositories/${r.id}`, icon: FolderGit2 }));
    fixes.filter((f) => match(testById[f.testId]?.name, f.id)).slice(0, 5).forEach((f) => out.push({ id: f.id, group: "Fixes", label: testById[f.testId]?.suite ?? f.id, hint: f.id, href: `/fixes/${f.id}`, icon: ShieldCheck }));
    prs.filter((p) => match(p.title, `#${p.number}`)).slice(0, 5).forEach((p) => out.push({ id: p.id, group: "Pull requests", label: p.title, hint: `#${p.number} · ${repoById[p.repoId]?.name}`, href: `/pull-requests?pr=${p.id}`, icon: GitPullRequest }));
    return out;
  }, [q, tests, allRepos, fixes, prs, testById, repoById]);

  const go = (r: Result | undefined) => {
    if (!r) return;
    navigate(r.href);
    setOpen(false);
    setQ("");
  };

  useEffect(() => {
    listRef.current?.querySelector(`[data-idx="${cursor}"]`)?.scrollIntoView({ block: "nearest" });
  }, [cursor]);

  let lastGroup = "";
  return (
    <DialogPrimitive.Root open={open} onOpenChange={(o) => { setOpen(o); if (!o) setQ(""); }}>
      <DialogPrimitive.Trigger asChild>
        <button className="flex h-8 w-full max-w-[340px] items-center gap-2 rounded-md border border-border bg-surface px-2.5 text-[13px] text-ink-4 shadow-xs transition-colors hover:border-border-strong">
          <Search className="size-3.5" />
          <span className="flex-1 text-left">Search tests, repos, fixes…</span>
          <kbd className="rounded border border-border bg-subtle px-1.5 font-mono text-[10px] text-ink-3">Ctrl K</kbd>
        </button>
      </DialogPrimitive.Trigger>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-ink/20 data-[state=open]:animate-fade-in" />
        <DialogPrimitive.Content className="fixed left-1/2 top-[14vh] z-50 w-[calc(100vw-2rem)] max-w-xl -translate-x-1/2 overflow-hidden rounded-xl border border-border bg-surface shadow-pop data-[state=open]:animate-slide-up focus:outline-none">
          <DialogPrimitive.Title className="sr-only">Search</DialogPrimitive.Title>
          <div className="flex items-center gap-2 border-b border-border px-3.5">
            <Search className="size-4 text-ink-4" />
            <input
              autoFocus
              value={q}
              onChange={(e) => { setQ(e.target.value); setCursor(0); }}
              onKeyDown={(e) => {
                if (e.key === "ArrowDown") { e.preventDefault(); setCursor((c) => Math.min(results.length - 1, c + 1)); }
                if (e.key === "ArrowUp") { e.preventDefault(); setCursor((c) => Math.max(0, c - 1)); }
                if (e.key === "Enter") go(results[cursor]);
              }}
              placeholder="Search tests, repositories, fixes, pull requests…"
              className="h-12 flex-1 bg-transparent text-[14px] text-ink outline-none placeholder:text-ink-4"
            />
            <kbd className="rounded border border-border bg-subtle px-1.5 font-mono text-[10px] text-ink-3">Esc</kbd>
          </div>
          <div ref={listRef} className="max-h-[52vh] overflow-y-auto p-1.5 scroll-thin">
            {results.length === 0 && <div className="px-3 py-10 text-center text-[13px] text-ink-3">No results for “{q}”</div>}
            {results.map((r, i) => {
              const header = r.group !== lastGroup ? r.group : null;
              lastGroup = r.group;
              return (
                <div key={r.id}>
                  {header && <div className="px-2.5 pb-1 pt-2.5 text-[11px] font-medium uppercase tracking-wide text-ink-4">{header}</div>}
                  <button
                    data-idx={i}
                    onMouseEnter={() => setCursor(i)}
                    onClick={() => go(r)}
                    className={cn("flex w-full items-center gap-2.5 rounded-md px-2.5 py-2 text-left", i === cursor ? "bg-subtle" : "")}
                  >
                    <r.icon className="size-4 shrink-0 text-ink-3" />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[13px] text-ink">{r.label}</span>
                      {r.hint && <span className="block truncate text-[11px] text-ink-4">{r.hint}</span>}
                    </span>
                    {i === cursor && <CornerDownLeft className="size-3.5 text-ink-4" />}
                  </button>
                </div>
              );
            })}
          </div>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
