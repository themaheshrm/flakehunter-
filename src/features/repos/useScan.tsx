import { useState } from "react";
import { toast } from "sonner";
import type { Repository } from "@/types";
import { actions } from "@/state/store";
import { BackendRequiredDialog } from "./BackendRequiredDialog";

/** Start a scan: simulated for demo repositories, backend-gated for real ones. */
export function useScan() {
  const [blocked, setBlocked] = useState<Repository | null>(null);
  const scan = (repo: Repository) => {
    if (repo.source === "demo") {
      actions.simulateScan(repo.id);
      toast("Simulated scan started", { description: `${repo.name}@${repo.selectedBranch} — re-checking demo detections` });
    } else setBlocked(repo);
  };
  const dialog = <BackendRequiredDialog open={!!blocked} onOpenChange={(o) => !o && setBlocked(null)} action="Scanning" repoName={blocked?.fullName} />;
  return { scan, dialog };
}
