import { CheckCircle2, CircleDashed, Loader2, TriangleAlert, XCircle } from "lucide-react";
import type { ScanStatus } from "@/types";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";

export function ScanStatusBadge({ status }: { status: ScanStatus }) {
  switch (status) {
    case "running":
      return <Badge tone="accent"><Loader2 className="animate-spin" />Scanning</Badge>;
    case "healthy":
      return <Badge tone="ok"><CheckCircle2 />Healthy</Badge>;
    case "flaky_found":
      return <Badge tone="warn"><TriangleAlert />Flaky tests found</Badge>;
    case "failed":
      return <Badge tone="bad"><XCircle />Scan failed</Badge>;
    default:
      return <Badge tone="neutral"><CircleDashed />Never scanned</Badge>;
  }
}

export function HealthScore({ score, size = "sm" }: { score: number | null; size?: "sm" | "lg" }) {
  if (score == null) return <span className="text-xs text-ink-4">—</span>;
  const color = score >= 80 ? "#16a34a" : score >= 60 ? "#d97706" : "#dc2626";
  const r = size === "lg" ? 30 : 8;
  const sw = size === "lg" ? 5 : 2.5;
  const c = 2 * Math.PI * r;
  const dim = (r + sw) * 2;
  const ring = (
    <svg width={dim} height={dim} viewBox={`0 0 ${dim} ${dim}`} className="-rotate-90" aria-hidden>
      <circle cx={dim / 2} cy={dim / 2} r={r} fill="none" stroke="#f4f4f5" strokeWidth={sw} />
      <circle cx={dim / 2} cy={dim / 2} r={r} fill="none" stroke={color} strokeWidth={sw} strokeDasharray={c} strokeDashoffset={c * (1 - score / 100)} strokeLinecap="round" />
    </svg>
  );
  if (size === "lg")
    return (
      <span className="relative inline-grid place-items-center" aria-label={`Health score ${score}`}>
        {ring}
        <span className="absolute text-[18px] font-semibold text-ink tabular">{score}</span>
      </span>
    );
  return (
    <span className="inline-flex items-center gap-2" aria-label={`Health score ${score}`}>
      {ring}
      <span className={cn("text-[13px] font-medium text-ink tabular")}>{score}</span>
    </span>
  );
}

const LANG_COLOR: Record<string, string> = { Python: "#3572A5", TypeScript: "#3178c6", JavaScript: "#f1e05a", Go: "#00ADD8", Java: "#b07219", Rust: "#dea584", Ruby: "#701516" };

export function LanguageDot({ language }: { language: string }) {
  return (
    <span className="inline-flex items-center gap-1.5 text-[12px] text-ink-2">
      <span className="size-2 rounded-full" style={{ background: LANG_COLOR[language] ?? "#a1a1aa" }} />
      {language}
    </span>
  );
}
