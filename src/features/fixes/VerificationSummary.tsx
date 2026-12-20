import { CheckCircle2, CircleDashed, XCircle } from "lucide-react";
import type { Fix } from "@/types";
import { verificationChecks } from "@/lib/verification";
import { cn } from "@/lib/utils";

export function VerificationChecklist({ fix, qualityGateRequired = true, dense }: { fix: Fix; qualityGateRequired?: boolean; dense?: boolean }) {
  const checks = verificationChecks(fix, { qualityGateRequired });
  return (
    <ul className={cn("space-y-1.5", dense && "space-y-1")}>
      {checks.map((c) => (
        <li key={c.id} className="flex items-start gap-2.5">
          {c.passed === true ? <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-ok" /> : c.passed === false ? <XCircle className="mt-0.5 size-4 shrink-0 text-bad" /> : <CircleDashed className="mt-0.5 size-4 shrink-0 text-ink-4" />}
          <div className="min-w-0">
            <div className={cn("text-[13px]", c.passed === false ? "text-bad-ink" : "text-ink")}>{c.label}</div>
            {!dense && <div className="text-xs text-ink-3">{c.detail}</div>}
          </div>
        </li>
      ))}
    </ul>
  );
}

/** Before/after run outcomes, from recorded runs when available, else from the counts. */
export function outcomesFromCounts(executions: number, failures: number): ("pass" | "fail")[] {
  const out: ("pass" | "fail")[] = Array.from({ length: executions }, () => "pass");
  for (let i = 0; i < failures; i++) out[Math.floor(((i + 1) * executions) / (failures + 1))] = "fail";
  return out;
}
