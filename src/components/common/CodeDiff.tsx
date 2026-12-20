import { useMemo, useState } from "react";
import { Columns2, FileCode2, Rows3 } from "lucide-react";
import type { FileChange } from "@/types";
import { diffLines, diffStats, toSideBySide, unifiedPatch } from "@/lib/diff";
import { cn } from "@/lib/utils";
import { CopyButton } from "./CopyButton";
import { Button } from "@/components/ui/button";

type Mode = "split" | "unified";

/** Collapse long runs of unchanged lines, keeping `ctx` lines of context. */
function foldMask(types: boolean[], ctx = 3) {
  const keep = types.map(() => false);
  types.forEach((changed, i) => {
    if (changed) for (let k = Math.max(0, i - ctx); k <= Math.min(types.length - 1, i + ctx); k++) keep[k] = true;
  });
  return keep;
}

function Gutter({ no }: { no: number }) {
  return <span className="w-9 shrink-0 select-none pr-2 text-right text-ink-4">{no || ""}</span>;
}

function FileDiff({ file, mode, showAll }: { file: FileChange; mode: Mode; showAll: boolean }) {
  const ops = useMemo(() => diffLines(file.before, file.after), [file]);
  const rows = useMemo(() => toSideBySide(ops), [ops]);
  const stats = useMemo(() => diffStats(file.before, file.after), [file]);

  const lineCls = (t: string) =>
    t === "add" ? "bg-ok-soft text-ok-ink" : t === "del" ? "bg-bad-soft text-bad-ink" : t === "empty" ? "bg-[repeating-linear-gradient(135deg,#fafafa,#fafafa_4px,#f4f4f5_4px,#f4f4f5_8px)]" : "";

  const splitMask = foldMask(rows.map((r) => r.left.type !== "equal" || r.right.type !== "equal"));
  const uniMask = foldMask(ops.map((o) => o.type !== "equal"));

  const renderFold = (key: string) => (
    <div key={key} className="border-y border-border bg-subtle px-3 py-0.5 text-[11px] text-ink-4">⋯ unchanged lines</div>
  );

  return (
    <div className="overflow-hidden rounded-lg border border-border bg-surface">
      <div className="flex items-center justify-between gap-2 border-b border-border bg-canvas px-3 py-2">
        <div className="flex min-w-0 items-center gap-2 text-[12px]">
          <FileCode2 className="size-3.5 shrink-0 text-ink-3" />
          <span className="truncate font-mono text-ink">{file.path}</span>
          <span className="font-mono text-ok-ink">+{stats.additions}</span>
          <span className="font-mono text-bad-ink">−{stats.deletions}</span>
        </div>
        <CopyButton value={unifiedPatch(file.path, file.before, file.after)} toastLabel="Patch copied" aria-label="Copy patch" />
      </div>
      <div className="overflow-x-auto scroll-thin font-mono text-[12px] leading-[20px]">
        {mode === "split" ? (
          <div className="min-w-[720px]">
            {rows.map((r, i) => {
              if (!showAll && !splitMask[i]) return i > 0 && splitMask[i - 1] ? renderFold(`f${i}`) : i === 0 ? renderFold("f0") : null;
              return (
                <div key={i} className="grid grid-cols-2">
                  <div className={cn("flex border-r border-border", lineCls(r.left.type))}>
                    <Gutter no={r.left.no} />
                    <span className="w-4 shrink-0 select-none text-ink-4">{r.left.type === "del" ? "−" : ""}</span>
                    <pre className="whitespace-pre pr-3">{r.left.text}</pre>
                  </div>
                  <div className={cn("flex", lineCls(r.right.type))}>
                    <Gutter no={r.right.no} />
                    <span className="w-4 shrink-0 select-none text-ink-4">{r.right.type === "add" ? "+" : ""}</span>
                    <pre className="whitespace-pre pr-3">{r.right.text}</pre>
                  </div>
                </div>
              );
            })}
          </div>
        ) : (
          <div className="min-w-[520px]">
            {ops.map((o, i) => {
              if (!showAll && !uniMask[i]) return i > 0 && uniMask[i - 1] ? renderFold(`u${i}`) : i === 0 ? renderFold("u0") : null;
              return (
                <div key={i} className={cn("flex", lineCls(o.type))}>
                  <Gutter no={o.oldNo ?? 0} />
                  <Gutter no={o.newNo ?? 0} />
                  <span className="w-4 shrink-0 select-none text-ink-4">{o.type === "add" ? "+" : o.type === "del" ? "−" : ""}</span>
                  <pre className="whitespace-pre pr-3">{o.text}</pre>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}

export function CodeDiff({ files, defaultMode = "split" }: { files: FileChange[]; defaultMode?: Mode }) {
  const [mode, setMode] = useState<Mode>(defaultMode);
  const [showAll, setShowAll] = useState(false);
  const total = files.reduce(
    (acc, f) => {
      const s = diffStats(f.before, f.after);
      return { a: acc.a + s.additions, d: acc.d + s.deletions };
    },
    { a: 0, d: 0 },
  );
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="text-xs text-ink-3">
          {files.length} file{files.length === 1 ? "" : "s"} changed ·{" "}
          <span className="font-mono text-ok-ink">+{total.a}</span> <span className="font-mono text-bad-ink">−{total.d}</span>
        </div>
        <div className="flex items-center gap-1">
          <Button size="sm" variant="ghost" onClick={() => setShowAll((v) => !v)}>
            {showAll ? "Collapse unchanged" : "Expand all lines"}
          </Button>
          <div className="inline-flex rounded-md border border-border bg-subtle p-0.5">
            <button onClick={() => setMode("split")} className={cn("inline-flex h-6 items-center gap-1 rounded-[5px] px-2 text-xs", mode === "split" ? "bg-surface text-ink shadow-sm" : "text-ink-3")}>
              <Columns2 className="size-3" /> Split
            </button>
            <button onClick={() => setMode("unified")} className={cn("inline-flex h-6 items-center gap-1 rounded-[5px] px-2 text-xs", mode === "unified" ? "bg-surface text-ink shadow-sm" : "text-ink-3")}>
              <Rows3 className="size-3" /> Unified
            </button>
          </div>
        </div>
      </div>
      {files.map((f) => (
        <FileDiff key={f.path} file={f} mode={mode} showAll={showAll} />
      ))}
    </div>
  );
}
