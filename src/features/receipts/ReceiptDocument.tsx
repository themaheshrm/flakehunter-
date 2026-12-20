import type { ReactNode } from "react";
import { CheckCircle2, CircleDashed, FlaskConical, Sparkles, XCircle } from "lucide-react";
import type { ProofReceipt } from "@/lib/receipt";
import { LogoMark } from "@/components/layout/Logo";
import { RunStrip } from "@/components/common/RunStrip";
import { outcomesFromCounts } from "@/features/fixes/VerificationSummary";
import { formatDateTime, formatDuration, formatNumber } from "@/lib/format";
import { cn } from "@/lib/utils";

function Section({ n, title, children, className }: { n: string; title: string; children: ReactNode; className?: string }) {
  return (
    <section className={cn("border-t border-dashed border-border-strong px-8 py-5 print:px-6", className)}>
      <h3 className="mb-3 flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.12em] text-ink-3">
        <span className="font-mono text-ink-4">{n}</span>
        {title}
      </h3>
      {children}
    </section>
  );
}

function Row({ k, v, mono }: { k: string; v: ReactNode; mono?: boolean }) {
  return (
    <div className="flex items-baseline justify-between gap-6 py-1 text-[13px]">
      <dt className="shrink-0 text-ink-3">{k}</dt>
      <span className="mx-1 flex-1 translate-y-[-3px] border-b border-dotted border-border-strong" aria-hidden />
      <dd className={cn("text-right font-medium text-ink", mono && "font-mono text-[12px]")}>{v}</dd>
    </div>
  );
}

const pct = (x: number) => `${(x * 100).toFixed(1)}%`;

export function ReceiptDocument({ r, fingerprint, verifiedOk }: { r: ProofReceipt; fingerprint: string | null; verifiedOk?: boolean | null }) {
  const notLive = r.dataSource !== "live";
  return (
    <article className="relative mx-auto w-full max-w-[820px] overflow-hidden rounded-xl border border-border bg-surface shadow-[0_1px_2px_rgb(0_0_0/0.04),0_24px_48px_-24px_rgb(0_0_0/0.18)] print:max-w-none print:rounded-none print:border-0 print:shadow-none">
      <div className="flex h-1 w-full print:hidden" aria-hidden>
        <span className="flex-1 bg-ink" />
        <span className="w-24 bg-accent" />
        <span className="w-10 bg-ok" />
      </div>

      <header className="flex flex-wrap items-start justify-between gap-6 px-8 pb-6 pt-7 print:px-6">
        <div>
          <div className="flex items-center gap-2.5">
            <LogoMark className="size-7" />
            <div>
              <div className="text-[13px] font-semibold tracking-[-0.01em]">FlakeHunter</div>
              <div className="text-[11px] text-ink-4">Every PR comes with proof.</div>
            </div>
          </div>
          <h2 className="mt-6 text-[26px] font-semibold tracking-[-0.025em] text-ink">Proof Receipt</h2>
          <div className="mt-1 font-mono text-[12px] text-ink-3">{r.receiptId} · {formatDateTime(r.generatedAt)}</div>
        </div>
        <div className="flex flex-col items-end gap-2">
          <div className="rotate-[-4deg] rounded-md border-2 border-ok px-3 py-1.5 text-center text-ok-ink">
            <div className="flex items-center gap-1.5 text-[18px] font-bold tracking-[0.14em]"><CheckCircle2 className="size-5" />VERIFIED</div>
            <div className="text-[10px] font-medium tracking-wide">ALL {r.checks.length} CHECKS PASSED</div>
          </div>
          {notLive && (
            <span className="mt-2 inline-flex items-center gap-1 rounded border border-warn/40 bg-warn-soft px-1.5 py-0.5 text-[10px] font-semibold tracking-wide text-warn-ink">
              {r.dataSource === "demo" ? <FlaskConical className="size-3" /> : <Sparkles className="size-3" />}
              {r.dataSource === "demo" ? "DEMO DATA" : "SIMULATED"}
            </span>
          )}
        </div>
      </header>

      <Section n="01" title="Subject">
        <dl>
          <Row k="Repository" v={`${r.repository.fullName} @ ${r.repository.branch}`} mono />
          <Row k="Pull request" v={r.pullRequest.url ? <a href={r.pullRequest.url} className="underline">#{r.pullRequest.number}</a> : <span>#{r.pullRequest.number} <span className="font-sans text-[11px] font-normal text-ink-4">(demo record, not on GitHub)</span></span>} mono />
          <Row k="PR branch" v={r.pullRequest.branch} mono />
          <Row k="Test" v={<span className="break-all">{r.test.name}</span>} mono />
        </dl>
      </Section>

      <Section n="02" title="Result">
        <div className="grid gap-4 sm:grid-cols-[1fr_auto_1fr] sm:items-center">
          <div className="rounded-lg border border-bad/20 bg-bad-soft/40 p-4">
            <div className="text-[11px] font-medium uppercase tracking-wide text-bad-ink/80">Before</div>
            <div className="mt-1 text-[34px] font-semibold leading-none tracking-[-0.02em] text-bad-ink tabular">{pct(r.before.flakeRate)}</div>
            <div className="mt-1 text-xs text-ink-3 tabular">{r.before.failures} failures in {formatNumber(r.before.executions)} executions</div>
            <RunStrip className="mt-3" outcomes={outcomesFromCounts(r.before.executions, r.before.failures)} columns={50} />
          </div>
          <div className="text-center text-[22px] text-ink-4">→</div>
          <div className="rounded-lg border border-ok/25 bg-ok-soft/50 p-4">
            <div className="text-[11px] font-medium uppercase tracking-wide text-ok-ink/80">After</div>
            <div className="mt-1 text-[34px] font-semibold leading-none tracking-[-0.02em] text-ok-ink tabular">{pct(r.after.flakeRate)}</div>
            <div className="mt-1 text-xs text-ink-3 tabular">{r.after.failures} failures in {formatNumber(r.after.executions)} executions</div>
            <RunStrip className="mt-3" outcomes={outcomesFromCounts(r.after.executions, r.after.failures)} columns={50} />
          </div>
        </div>
      </Section>

      <Section n="03" title="Root cause">
        <p className="text-[13px] text-ink"><b className="font-semibold">{r.rootCause.category}</b> <span className="text-ink-3">· {Math.round(r.rootCause.confidence * 100)}% confidence</span></p>
        <p className="mt-1 text-[13px] text-ink-2">{r.rootCause.summary}</p>
        <ul className="mt-2.5 space-y-1">
          {r.rootCause.evidence.map((e) => (
            <li key={e} className="flex gap-2 text-xs text-ink-3"><span className="mt-1.5 size-1 shrink-0 rounded-full bg-ink-4" />{e}</li>
          ))}
        </ul>
      </Section>

      <Section n="04" title="Patch">
        <p className="text-[13px] text-ink">{r.patch.summary}</p>
        <ul className="mt-2 space-y-1">
          {r.patch.files.map((f) => (
            <li key={f.path} className="flex items-center justify-between rounded-md bg-canvas px-2.5 py-1.5 font-mono text-[12px]">
              <span className="text-ink-2">{f.path}</span>
              <span><span className="text-ok-ink">+{f.additions}</span> <span className="text-bad-ink">−{f.deletions}</span></span>
            </li>
          ))}
        </ul>
      </Section>

      <Section n="05" title="Validation">
        <div className="grid gap-x-10 sm:grid-cols-2">
          <dl>
            <Row k="Post-fix executions" v={`${r.after.executions}, ${r.after.failures} failed`} />
            <Row k="Regression suite" v={r.regression ? `${r.regression.passed}/${r.regression.total} passed` : "—"} />
            <Row k="SonarQube Quality Gate" v={r.qualityGate ? <span className={r.qualityGate.status === "OK" ? "text-ok-ink" : "text-bad-ink"}>{r.qualityGate.status === "OK" ? "Passed" : "Failed"}</span> : "—"} />
            <Row k="AI repair attempts" v={`${r.repairAttempts.count} of ${r.repairAttempts.limit}`} />
          </dl>
          <ul className="mt-2 space-y-1.5 sm:mt-0">
            {r.checks.map((c) => (
              <li key={c.label} className="flex items-start gap-2 text-[12.5px]">
                {c.passed === true ? <CheckCircle2 className="mt-0.5 size-3.5 shrink-0 text-ok" /> : c.passed === false ? <XCircle className="mt-0.5 size-3.5 shrink-0 text-bad" /> : <CircleDashed className="mt-0.5 size-3.5 shrink-0 text-ink-4" />}
                <span className="text-ink-2">{c.label}</span>
              </li>
            ))}
          </ul>
        </div>
        {r.repairAttempts.count > 1 && (
          <p className="mt-3 rounded-md bg-canvas px-3 py-2 text-xs text-ink-3">
            Attempt history: {r.repairAttempts.outcomes.map((o, i) => `#${i + 1} ${o.replace(/_/g, " ")}`).join(" → ")}. Earlier findings were fed back to the Fixer.
          </p>
        )}
      </Section>

      <Section n="06" title="Cost & duration">
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          {[
            ["Model cost (USD)", `$${r.cost.usd.toFixed(4)}`],
            ["Model cost (INR)", `₹${r.cost.inr.toFixed(2)}`],
            ["Tokens", formatNumber(r.cost.tokens)],
            ["Duration", formatDuration(r.durationMs)],
          ].map(([k, v]) => (
            <div key={k}>
              <div className="text-[11px] text-ink-4">{k}</div>
              <div className="text-[15px] font-semibold tabular">{v}</div>
            </div>
          ))}
        </div>
        <p className="mt-2 text-[11px] text-ink-4">Model {r.cost.model} · rate ₹{r.cost.usdToInrRate}/USD{notLive ? " · costs are estimates from the simulation, not billed usage" : ""}</p>
      </Section>

      <footer className="border-t border-dashed border-border-strong bg-canvas px-8 py-4 print:px-6">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="min-w-0">
            <div className="text-[10px] font-semibold uppercase tracking-[0.12em] text-ink-4">Fingerprint (SHA-256 of canonical receipt JSON)</div>
            <div className="mt-0.5 break-all font-mono text-[11px] text-ink-2">{fingerprint ? `sha256:${fingerprint}` : "computing…"}</div>
          </div>
          {verifiedOk != null && (
            <span className={cn("inline-flex items-center gap-1 text-[11px] font-medium", verifiedOk ? "text-ok-ink" : "text-bad-ink")}>
              {verifiedOk ? <CheckCircle2 className="size-3.5" /> : <XCircle className="size-3.5" />}
              {verifiedOk ? "Integrity check passed" : "Mismatch"}
            </span>
          )}
        </div>
        {notLive && (
          <p className="mt-2 text-[11px] text-warn-ink">
            {r.dataSource === "demo" ? "DEMO DATA." : "SIMULATED."} This receipt was generated from {r.dataSource === "demo" ? "preloaded sample data" : "a scripted in-browser simulation"}. No real tests, model calls, SonarQube scans or GitHub pull requests were involved.
          </p>
        )}
      </footer>
    </article>
  );
}
