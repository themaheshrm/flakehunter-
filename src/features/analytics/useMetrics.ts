import { useMemo } from "react";
import { aggregateByDate, buildDailyMetrics, toWeekly } from "@/data/analytics";
import { useAppState } from "@/state/store";

/** Demo telemetry for the given repositories and day range (empty when Demo Mode is off). */
export function useMetrics(repoIds: string[], days: number) {
  const seededAt = useAppState((s) => s.seededAt);
  const demoMode = useAppState((s) => s.prefs.demoMode);
  const all = useMemo(() => buildDailyMetrics(seededAt, ["repo_flaky_demo_app", "repo_payments", "repo_checkout", "repo_notify"], 180), [seededAt]);
  const key = repoIds.join(",");
  return useMemo(() => {
    const ids = new Set(key.split(","));
    const cutoff = new Date(seededAt - (days - 1) * 86_400_000).toISOString().slice(0, 10);
    const rows = demoMode ? all.filter((r) => ids.has(r.repoId) && r.date >= cutoff) : [];
    const daily = aggregateByDate(rows);
    return { rows, daily, weekly: toWeekly(daily), hasData: rows.length > 0 };
  }, [all, key, days, seededAt, demoMode]);
}
