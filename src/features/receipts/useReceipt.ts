import { useEffect, useMemo, useState } from "react";
import type { Fix } from "@/types";
import { useData } from "@/state/selectors";
import { useAppState } from "@/state/store";
import { buildReceipt, canonicalJson, sha256Hex, type ProofReceipt } from "@/lib/receipt";
import { fixVerdict } from "@/lib/verification";

/** A receipt exists only for a VERIFIED fix that has a pull request. */
export function useReceipt(fix: Fix | undefined) {
  const { testById, repoById, prById } = useData({ scoped: false });
  const rate = useAppState((s) => s.settings.usdToInr);
  const receipt = useMemo<ProofReceipt | null>(() => {
    if (!fix || fixVerdict(fix) !== "verified" || !fix.prId) return null;
    const t = testById[fix.testId];
    const r = repoById[fix.repoId];
    const p = prById[fix.prId];
    if (!t || !r || !p) return null;
    return buildReceipt(fix, t, r, p, rate);
  }, [fix, testById, repoById, prById, rate]);
  const [fp, setFp] = useState<{ for: ProofReceipt; hash: string } | null>(null);
  useEffect(() => {
    if (!receipt) return;
    let alive = true;
    sha256Hex(canonicalJson(receipt)).then((h) => alive && setFp({ for: receipt, hash: h }));
    return () => {
      alive = false;
    };
  }, [receipt]);
  return { receipt, fingerprint: fp && fp.for === receipt ? fp.hash : null };
}
