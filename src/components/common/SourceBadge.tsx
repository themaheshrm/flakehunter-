import { FlaskConical, Radio, Sparkles } from "lucide-react";
import type { DataSource, RepoSource } from "@/types";
import { Badge } from "@/components/ui/badge";
import { Tooltip } from "@/components/ui/tooltip";

const META: Record<DataSource, { label: string; tip: string; tone: "warn" | "accent" | "ok"; Icon: typeof Sparkles }> = {
  demo: { label: "DEMO DATA", tip: "Preloaded sample data for demonstration. Not from a connected repository.", tone: "warn", Icon: FlaskConical },
  simulated: { label: "SIMULATED", tip: "Produced by the in-browser scripted simulation. No real tests, AI calls or SonarQube scans were run.", tone: "accent", Icon: Sparkles },
  live: { label: "LIVE", tip: "Produced by a connected integration.", tone: "ok", Icon: Radio },
};

export function SourceBadge({ source, compact }: { source: DataSource | RepoSource; compact?: boolean }) {
  const key: DataSource = source === "github-public" ? "live" : (source as DataSource);
  const m = META[key];
  return (
    <Tooltip content={m.tip}>
      <span>
        <Badge tone={m.tone} className="font-semibold tracking-wide text-[10px]">
          <m.Icon />
          {compact ? m.label.split(" ")[0] : m.label}
        </Badge>
      </span>
    </Tooltip>
  );
}
