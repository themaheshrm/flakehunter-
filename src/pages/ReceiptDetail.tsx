import { useState } from "react";
import { Link, useParams } from "react-router-dom";
import { ArrowLeft, FileJson, FileText, Fingerprint, Link2, Printer, ShieldOff } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/common/EmptyState";
import { copyText } from "@/components/common/CopyButton";
import { ReceiptDocument } from "@/features/receipts/ReceiptDocument";
import { useReceipt } from "@/features/receipts/useReceipt";
import { downloadText } from "@/features/agents/LogViewer";
import { useData } from "@/state/selectors";
import { canonicalJson, receiptMarkdown, sha256Hex } from "@/lib/receipt";
import { fixVerdict } from "@/lib/verification";
import NotFound from "./NotFound";

export default function ReceiptDetail() {
  const { fixId = "" } = useParams();
  const { fixes } = useData({ scoped: false });
  const fix = fixes.find((f) => f.id === fixId);
  const { receipt, fingerprint } = useReceipt(fix);
  const [integrity, setIntegrity] = useState<boolean | null>(null);

  if (!fix) return <NotFound what="Proof receipt" />;
  if (!receipt) {
    const v = fixVerdict(fix);
    return (
      <EmptyState
        className="mt-12"
        icon={ShieldOff}
        title="No proof receipt for this fix"
        description={v === "needs_review" ? "The fix exhausted its repair attempts and needs human review. Receipts are issued only for verified fixes." : "Receipts are issued only after every validation check passes and a pull request exists."}
        action={<Button asChild><Link to={`/fixes/${fix.id}`}>View verification report</Link></Button>}
      />
    );
  }

  const verify = async () => {
    const again = await sha256Hex(canonicalJson(receipt));
    const ok = again === fingerprint;
    setIntegrity(ok);
    if (ok) toast.success("Fingerprint verified", { description: "The receipt contents match the recorded evidence." });
    else toast.error("Fingerprint mismatch");
  };

  return (
    <>
      <div className="no-print mb-5 flex flex-wrap items-center justify-between gap-3">
        <Link to="/receipts" className="inline-flex items-center gap-1 text-xs text-ink-3 hover:text-ink"><ArrowLeft className="size-3" /> Proof Receipts</Link>
        <div className="flex flex-wrap items-center gap-1.5">
          <Button size="sm" onClick={async () => { if (await copyText(window.location.href)) toast.success("Link copied", { description: "Links open this browser workspace. Public sharing requires the backend." }); }}>
            <Link2 /> Copy link
          </Button>
          <Button size="sm" onClick={async () => { if (fingerprint && (await copyText(receiptMarkdown(receipt, fingerprint)))) toast.success("Markdown copied", { description: "Paste it into a PR comment or Slack." }); }} disabled={!fingerprint}>
            <FileText /> Copy Markdown
          </Button>
          <Button size="sm" onClick={() => downloadText(`${receipt.receiptId}.json`, JSON.stringify({ ...receipt, fingerprint: `sha256:${fingerprint}` }, null, 2), "application/json")} disabled={!fingerprint}>
            <FileJson /> JSON
          </Button>
          <Button size="sm" onClick={verify} disabled={!fingerprint}><Fingerprint /> Verify integrity</Button>
          <Button size="sm" variant="primary" onClick={() => window.print()}><Printer /> Print / PDF</Button>
        </div>
      </div>
      <div className="grid-dots -mx-4 rounded-xl px-4 py-8 md:-mx-8 md:px-8 print:m-0 print:bg-none print:p-0">
        <ReceiptDocument r={receipt} fingerprint={fingerprint} verifiedOk={integrity} />
      </div>
      <p className="no-print mx-auto mt-4 max-w-[820px] text-center text-xs text-ink-4">
        The fingerprint is a SHA-256 hash of the canonical receipt JSON. Change any value, such as a failure count, and it no longer matches.{" "}
        <Link to={`/fixes/${fix.id}`} className="text-ink-2 underline-offset-2 hover:underline">Full verification report →</Link>
      </p>
    </>
  );
}
