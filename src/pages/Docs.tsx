import { useEffect, type ReactNode } from "react";
import { Link, useLocation } from "react-router-dom";
import { Check, Minus } from "lucide-react";
import { PageHeader } from "@/components/common/PageHeader";
import { Card } from "@/components/ui/card";
import { Pipeline } from "@/components/common/Pipeline";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";

const TOC = [
  ["tour", "Five-minute demo tour"],
  ["problem", "The problem"],
  ["agents", "How the agents collaborate"],
  ["verification", "When a fix counts as verified"],
  ["sonar", "SonarQube feedback loop"],
  ["receipts", "Proof receipts"],
  ["recovery", "Checkpoints & recovery"],
  ["honesty", "What is real and what is simulated"],
  ["architecture", "Architecture"],
  ["backend", "Running the backend"],
] as const;

function H({ id, children }: { id: string; children: ReactNode }) {
  return <h2 id={id} className="scroll-mt-20 pt-8 text-[17px] font-semibold tracking-[-0.01em] text-ink first:pt-0">{children}</h2>;
}
function P({ children }: { children: ReactNode }) {
  return <p className="mt-2 text-[13.5px] leading-relaxed text-ink-2">{children}</p>;
}
function Code({ children }: { children: string }) {
  return <pre className="mt-3 overflow-x-auto rounded-lg bg-ink px-4 py-3 font-mono text-[12px] leading-5 text-zinc-100 scroll-thin">{children}</pre>;
}

export default function Docs() {
  const { hash } = useLocation();
  useEffect(() => {
    if (hash) document.getElementById(hash.slice(1))?.scrollIntoView({ behavior: "smooth" });
  }, [hash]);

  return (
    <>
      <PageHeader title="Documentation" description="How FlakeHunter finds, fixes and proves fixes for flaky tests." />
      <div className="grid gap-8 lg:grid-cols-[220px_1fr]">
        <nav className="hidden lg:block">
          <ul className="sticky top-20 space-y-0.5 text-[13px]">
            {TOC.map(([id, label]) => (
              <li key={id}><a href={`#${id}`} className="block rounded-md px-2.5 py-1.5 text-ink-3 hover:bg-subtle hover:text-ink">{label}</a></li>
            ))}
          </ul>
        </nav>
        <Card className="min-w-0 px-6 py-6 md:px-10 md:py-8">
          <article className="max-w-3xl">
            <H id="tour">Five-minute demo tour</H>
            <ol className="mt-3 list-decimal space-y-2 pl-5 text-[13.5px] text-ink-2">
              <li><Link className="font-medium text-accent-ink hover:underline" to="/">Overview</Link>: the flagship card shows <span className="font-mono">flaky-demo-app</span> going from 7/100 failures to 0/100.</li>
              <li><Link className="font-medium text-accent-ink hover:underline" to="/tests/t_cart_discount">Test investigation</Link>: failure history, execution timeline and the evidence that a module-level price cache leaks state between tests.</li>
              <li>Click <b>Replay scenario live</b>, then follow the <Link className="font-medium text-accent-ink hover:underline" to="/agents">Agent Control Center</Link>. Attempt 1 fails the Quality Gate, the finding goes back to the Fixer, and attempt 2 passes.</li>
              <li>Mid-run, press <b>Simulate interruption</b> or reload the page, then <b>Resume from checkpoint</b>.</li>
              <li>Open the generated <Link className="font-medium text-accent-ink hover:underline" to="/receipts">Proof Receipt</Link> and press <b>Verify integrity</b>.</li>
              <li>For the failure path, run <span className="font-mono">test_webhook_delivery_succeeds</span>: three rejected attempts end in <b>NEEDS HUMAN REVIEW</b> with no PR.</li>
            </ol>

            <H id="problem">The problem</H>
            <P>A flaky test passes and fails on the same code. Teams lose hours to re-runs, learn to ignore red builds, and eventually miss real regressions. Fixing flakiness is tedious: you have to reproduce it statistically, find a nondeterministic cause, and prove the fix rather than hope.</P>

            <H id="agents">How the agents collaborate</H>
            <div className="mt-4"><Pipeline compact /></div>
            <ul className="mt-2 space-y-1.5 text-[13.5px] text-ink-2">
              <li><b>Scout</b> runs the test repeatedly under randomized order and parallelism to measure the flake rate.</li>
              <li><b>Diagnosis</b> clusters failure traces and correlates them with order, worker and timing to name a root cause, with evidence and confidence.</li>
              <li><b>Fixer</b> writes the smallest patch that removes the nondeterminism, using feedback from earlier rejected attempts.</li>
              <li><b>Gatekeeper</b> re-runs the test and the full regression suite on the patch branch and enforces the retry limit.</li>
              <li><b>SonarQube Quality</b> analyzes the branch. A failing Quality Gate is not a report: its findings become the Fixer’s next input.</li>
            </ul>

            <H id="verification">When a fix counts as verified</H>
            <P>VERIFIED is never stored as a label. It is recomputed from evidence each time (<span className="font-mono">src/lib/verification.ts</span>) and requires all of:</P>
            <ul className="mt-2 space-y-1 text-[13.5px] text-ink-2">
              {["Flakiness reproduced on the baseline (failures > 0)", "At least the configured number of post-fix executions (default 100)", "Zero failures after the patch", "Regression suite passes", "SonarQube Quality Gate passes (unless explicitly disabled in Settings)"].map((x) => (
                <li key={x} className="flex gap-2"><Check className="mt-0.5 size-4 shrink-0 text-ok" />{x}</li>
              ))}
            </ul>

            <H id="sonar">SonarQube feedback loop</H>
            <P>Fixer generates a patch → Gatekeeper executes tests → SonarQube analyzes the branch → the Quality Gate evaluates → failed findings return to the Fixer → retry within the limit. After three unsuccessful attempts automated repair stops, the test is marked NEEDS HUMAN REVIEW, and every patch, run and log is kept.</P>

            <H id="receipts">Proof receipts</H>
            <P>Every verified pull request gets a receipt with the repository, PR, test, root cause and evidence, before/after rates, execution counts, patch summary, regression results, Quality Gate, attempt count, model cost in USD and INR, duration and timestamp. Its SHA-256 fingerprint is computed over canonical JSON, so any edit is detectable. Receipts export to Markdown (for the PR), JSON (for audits) and PDF (via print).</P>

            <H id="recovery">Checkpoints & recovery</H>
            <P>A checkpoint is written at every step boundary. In the browser build the whole state is persisted to localStorage on every change. On reload, in-flight runs become <i>interrupted</i>, and resuming restores the last checkpoint and repeats the current step. Unit tests in <span className="font-mono">src/state/engine.test.ts</span> check that an interrupted, serialized and resumed run ends with the same result as an uninterrupted one.</P>
            <P>The backend’s checkpoint store (<span className="font-mono">backend/app/checkpoints.py</span>) persists checkpoints transactionally and is tested for save, load and reads after a restart. Server-side workers that resume from it are not built yet, so server-side recovery is not claimed.</P>

            <H id="honesty">What is real and what is simulated</H>
            <div className="mt-3 overflow-hidden rounded-lg border border-border">
              <Table>
                <THead><TR><TH>Capability</TH><TH>In this build</TH></TR></THead>
                <TBody>
                  {[
                    ["UI, navigation, filters, search, charts, diff viewer", true, "Fully functional"],
                    ["Verification rule & receipt fingerprint", true, "Real logic, unit tested"],
                    ["Checkpoint persistence & resume (browser)", true, "Real, unit tested"],
                    ["GitHub repository lookup", true, "Real public REST API, read-only, no token"],
                    ["Backend health, checkpoint store", true, "FastAPI + SQLAlchemy, pytest covered"],
                    ["Agent execution (Scout → Receipt)", false, "Scripted simulation, labelled SIMULATED"],
                    ["Test execution, AI model calls", false, "Not performed; require backend runner & key"],
                    ["SonarQube analysis", false, "Simulated values; live client stubbed in backend"],
                    ["GitHub pull requests", false, "Demo records only; never shown as real"],
                    ["Preloaded repositories, tests, telemetry", false, "DEMO DATA"],
                  ].map(([cap, real, note]) => (
                    <TR key={String(cap)}>
                      <TD className="text-ink">{cap}</TD>
                      <TD><span className="inline-flex items-center gap-1.5 text-xs">{real ? <Check className="size-3.5 text-ok" /> : <Minus className="size-3.5 text-warn" />}{note}</span></TD>
                    </TR>
                  ))}
                </TBody>
              </Table>
            </div>

            <H id="architecture">Architecture</H>
            <Code>{`frontend (this app)                     backend/ (FastAPI)
React · Vite · TypeScript · Tailwind     app/main.py            REST API (/api/*)
TanStack Query → /api (Vite proxy)       app/checkpoints.py     durable checkpoint store
src/state/engine.ts  pure state machine  app/models.py          SQLAlchemy models (Postgres)
src/state/store.ts   persisted store     app/agents/*.py        agent interfaces (Scout…Sonar)
src/lib/verification.ts  verdict rule    app/integrations/      GitHub App, SonarQube, model API
src/lib/receipt.ts   receipt + sha256    tests/                 pytest`}</Code>

            <H id="backend">Running the backend</H>
            <Code>{`cd backend
python -m venv .venv && .venv\\Scripts\\activate      # macOS/Linux: source .venv/bin/activate
pip install -r requirements.txt
copy .env.example .env                               # then fill in credentials
uvicorn app.main:app --reload --port 8000
pytest                                               # checkpoint store & API tests`}</Code>
            <P>With the API on port 8000 the Vite dev server proxies <span className="font-mono">/api</span> to it, and <Link to="/status" className="text-accent-ink hover:underline">System Status</Link> reports which integrations are configured. Secrets stay in <span className="font-mono">backend/.env</span> and never reach the browser.</P>
          </article>
        </Card>
      </div>
    </>
  );
}
