import { Link } from "react-router-dom";
import type { ActivityEvent } from "@/types";
import { AgentIcon } from "@/components/common/AgentIcon";
import { timeAgo, formatDateTime } from "@/lib/format";
import { cn } from "@/lib/utils";
import { Tooltip } from "@/components/ui/tooltip";

const TONE_RING: Record<ActivityEvent["tone"], string> = {
  ok: "text-ok-ink border-ok/30 bg-ok-soft",
  bad: "text-bad-ink border-bad/25 bg-bad-soft",
  warn: "text-warn-ink border-warn/30 bg-warn-soft",
  accent: "text-accent-ink border-accent/25 bg-accent-soft",
  neutral: "text-ink-2 border-border bg-surface",
};

export function ActivityFeed({ events, repoName, limit = 10 }: { events: ActivityEvent[]; repoName: (id: string | null) => string | undefined; limit?: number }) {
  const list = events.slice(0, limit);
  return (
    <ol className="relative">
      {list.map((e, i) => {
        const body = (
          <div className="flex gap-3 rounded-md px-1 py-2 transition-colors group-hover:bg-canvas">
            <div className="relative flex flex-col items-center">
              <span className={cn("grid size-7 place-items-center rounded-md border", TONE_RING[e.tone])}>
                <AgentIcon agent={e.agent} />
              </span>
              {i < list.length - 1 && <span className="mt-1 w-px flex-1 bg-border" />}
            </div>
            <div className="min-w-0 flex-1 pb-1">
              <div className="flex items-baseline justify-between gap-3">
                <span className="truncate text-[13px] font-medium text-ink">{e.title}</span>
                <Tooltip content={formatDateTime(e.at)}>
                  <span className="shrink-0 text-[11px] text-ink-4 tabular">{timeAgo(e.at)}</span>
                </Tooltip>
              </div>
              <p className="mt-0.5 line-clamp-2 text-xs text-ink-3">{e.detail}</p>
              {repoName(e.repoId) && <span className="mt-1 inline-block font-mono text-[11px] text-ink-4">{repoName(e.repoId)}</span>}
            </div>
          </div>
        );
        return (
          <li key={e.id} className="group">
            {e.href ? <Link to={e.href}>{body}</Link> : body}
          </li>
        );
      })}
    </ol>
  );
}
