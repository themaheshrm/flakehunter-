# FlakeHunter

**Every PR comes with proof.**

FlakeHunter is a team of agents that finds flaky tests by rerunning a real test suite, diagnoses each one with an LLM,
writes a minimal fix, and opens a pull request only after the fix survives a statistical rerun check, the full suite
and the SonarQube Cloud quality gate. Built for the WeMakeDevs NIGHTSHIFT hackathon; it runs unattended overnight as
one durable [Omega](https://www.npmjs.com/package/@future-agi/omega-core) workflow.

## The agent team

| Agent | What it does | Code |
|---|---|---|
| **Scout** | Reruns the target repo's real test suite 50 times in a seeded shuffled file order and classifies every test as flaky, failing or stable. | `agents/src/scout-workflow.ts`, `summary.ts` |
| **Diagnostician** | LLM (Gemini via Omega) that names the root cause (shared state / test order / timing / randomness / network / other) and must cite rerun numbers that really failed. | `agents/src/agents.ts`, `evidence.ts` |
| **Fixer** | LLM that writes a minimal patch on branch `flakehunter/<test>`, or quarantines the test with a reason when it is not confident. A deterministic guard rejects patches that skip, delete or rename the test. | `agents/src/agents.ts`, `fixer-guard.ts` |
| **Gatekeeper** | Deterministic, no LLM: N verification reruns, one full-suite run against Scout's baseline, and the SonarQube Cloud quality gate. Sends exact failures back to the Fixer. | `agents/src/gatekeeper.ts`, `sonar.ts` |
| **Reporter** | Writes a Proof Receipt JSON per test (root cause, evidence, before → after, confidence, suite, Sonar gate, attempts, LLM cost, duration) and a summary per shift; `morning-report.ts` turns a shift into a [morning report](#morning-report). | `agents/src/receipt.ts`, `morning-report.ts` |

## Architecture

```mermaid
flowchart LR
    S[Scout<br/>50 shuffled reruns] --> T{flaky tests?}
    T -- none / all pending --> S
    T -- next test --> D[Diagnostician<br/>root cause + cited reruns]
    D --> F[Fixer<br/>patch on flakehunter/&lt;test&gt;]
    F -- not confident --> Q[QUARANTINED]
    F --> G1[Gatekeeper: N reruns<br/>target must pass all]
    G1 -- pass --> G2[Gatekeeper: full suite<br/>no regressions]
    G2 -- pass --> G3[Gatekeeper: SonarQube Cloud<br/>PR quality gate]
    G3 -- OK --> PR[PR marked ready<br/>+ Proof Receipt]
    G1 -- fail --> R{attempt &lt; 3?}
    G2 -- fail --> R
    G3 -- ERROR --> R
    R -- yes: exact output / Sonar issues --> F
    R -- no --> H[NEEDS_HUMAN<br/>evidence kept]
    G3 -- unreachable --> U[SONAR_UNAVAILABLE<br/>never counted as a pass]
```

VERIFIED is given only when all three Gatekeeper checks pass. If SonarQube Cloud has not analysed the branch within
3 minutes, the Gatekeeper opens a draft PR, waits for the PR analysis, then marks the PR ready (gate OK) or closes it.

## How Omega is used

`@future-agi/omega-core` / `@future-agi/omega-sdk` 1.9.0. Every API was read from the type definitions in
`node_modules/@future-agi/*/dist/*.d.ts` and checked with probe scripts; details in [agents/README.md](agents/README.md).

| API | Used for |
|---|---|
| `defineWorkflow`, `inputStep`, `toolStep`, `outputStep`, `workflowEdge` (omega-core `/framework`) | the night-shift graph `in → tick → out` |
| `workflowLoopEdge(src, tgt, { until, maxPasses })` | the `tick → tick` loop (max 1000 passes), until `output.content.done` |
| `tool({ …, returnsCommand: true })` + `omegaCommand.update` + `state.channels` + `inputFrom: "state"` | the whole shift state (phase, current test, attempts, spend) lives in the checkpoint, not in process memory |
| `FileWorkflowRunStore` + `createWorkflowCheckpointer({ store, durability: "sync" })` | durable on-disk checkpoints after every pass |
| `app.runWorkflow(wf, input, { threadId, checkpointer, maxSupersteps })` | the same `threadId` resumes a killed shift from its last checkpoint |
| `app.getWorkflowState(threadId, { checkpointer })` | reads the checkpoint id to log `RESUMED from checkpoint <id>` |
| `createProviderFromModel("gemini:…")`, `agent({…})`, `app.runJson(id, prompt, { output: { schema } })` | Diagnostician and Fixer, with JSON Schema-validated output |
| `createSpendBudgetLedger`, `createSpendBudgetedModelProvider`, `knownModelPrice` | enforces `budgetUsd` and measures the LLM cost written to each receipt |

## How to run

Requires Node 22.18+ and the GitHub CLI (`gh auth login`), used to open the PRs.

```bash
cd agents
npm install
cp .env.example .env      # then fill in the keys below
npm test                  # unit + integration tests
npm start -- --hours 7    # the night shift
```

`agents/.env` (git-ignored) needs:

```
GEMINI_API_KEY=
SONAR_TOKEN=
SONAR_ORGANIZATION=
SONAR_PROJECT_KEY=
```

Options: `--budget-usd 3` (LLM budget), `--only pricing` (work on matching tests only), `--new` (start a new shift
instead of resuming). Settings are in `agents/scout.config.json`. `npm start` without `--hours` runs Scout alone.

Every step is appended to `agents/runs/<shift-id>.jsonl` with timestamps; receipts go to `agents/runs/receipts/`.

## Pull-the-plug test

1. `cd agents && npm start -- --hours 1 --new` and wait until it is working (`cycle 1 triage…`, `diagnosing…`).
2. Kill it hard: close the terminal, or `taskkill /F /PID <pid>` (Windows) / `kill -9 <pid>`.
3. Run `npm start -- --hours 1` again (no `--new`). The first line is

   ```
   [night] RESUMED from checkpoint <checkpoint-id> (shift <shift-id>, cycle <n>, phase <phase>, test <test> attempt <n>, tick <n>, spent $<usd>)
   ```

**What it means:** `runs/active-shift.json` names the shift, and Omega loads that shift's last saved checkpoint for the
same `threadId`. Everything in the shift state (phase, test, attempt, feedback, deadline, money spent) comes back from
disk, so the shift continues where it was, keeps its original deadline and budget, and does not start over. Only the
pass in progress when the plug was pulled is redone; a half-written Scout rerun has no commit line in the log and
is ignored.

## Results

Target: `target-repo/`, 13 tests, 4 of them deliberately flaky.

**The fixing shift** `shift-20261222-183410-0681` ([log](agents/runs/shift-20261222-183410-0681.jsonl.gz),
[summary](agents/runs/shift-20261222-183410-0681-shift-summary.json)) fixed all four tests in its first 16 minutes:

| Test | Root cause (Diagnostician) | Before | After | Attempts | Suite | Sonar gate | PR |
|---|---|---|---|---|---|---|---|
| `pricing › book costs its catalog price` | shared state: `applyCoupon()` writes discounts back into the module-level `priceCache` | 26/50 failed | 0/20 | 3 | PASS | OK | [#4](https://github.com/themaheshrm/flakehunter-/pull/4) |
| `report › report lists the users table` | test order: fails when `migrate.test.js` runs after it | 24/50 | 0/20 | 1 | PASS | OK | [#5](https://github.com/themaheshrm/flakehunter-/pull/5) |
| `codes › generated code has exactly 3 digits` | randomness: codes under 100 are not zero-padded | 5/50 | 0/29 | 1 | PASS | OK | [#6](https://github.com/themaheshrm/flakehunter-/pull/6) |
| `quote › quote arrives within 22 ms` | timing: 0–25 ms latency against a 22 ms budget | 5/50 | 0/29 | 1 | PASS | OK | [#7](https://github.com/themaheshrm/flakehunter-/pull/7) |

All four are **VERIFIED** ([receipts](agents/runs/receipts/)). The shared-state test needed the retry loop: attempts 1
and 2 still failed a verification rerun, and the Gatekeeper's failure output went back to the Fixer.
LLM cost for the shift: **$0.035** (11 Gemini calls, `gemini-3.5-flash-lite`; ₹2.97 at the fixed rate of 85 in
`scout.config.json`, not a live exchange rate).

That shift was started for 7 hours but stopped after 2h41m (949 cycles) on the 1000-pass loop limit, because cycles
with no work left took about 10 s. Passes are now paced to at least `hours × 3600 / 950` seconds.

**The 7-hour shift** `shift-20261223-034217-10f3` ([log](agents/runs/shift-20261223-034217-10f3.jsonl.gz),
[summary](agents/runs/shift-20261223-034217-10f3-shift-summary.json)) ran the full 7 hours, 03:42–10:42 UTC, and ended
on `deadline reached`: 948 Scout cycles, 1000 passes, 944 idle waits. Every cycle reported the 4 tests as
`fix pending in PR #4–#7` and did not redo them, so it spent **$0**.

(Logs are gzipped: each raw log is about 270 MB, over GitHub's 100 MB file limit.)

## Morning report

[reports/morning-2026-12-23.html](reports/morning-2026-12-23.html) ([Markdown](reports/morning-2026-12-23.md)): the 7-hour
shift of 23 Dec 2026, built only from its log, summary and the receipts. Regenerate it with
`cd agents && node src/morning-report.ts --shift shift-20261223-034217-10f3`.

## Verification math

If a test fails with probability *p* per run, a fix that changed nothing still passes N reruns in a row with
probability (1 − p)^N. Requiring that to be at most 5% gives

```
N = ceil( ln(0.05) / ln(1 − p) )        clamped to 20 ≤ N ≤ 200
```

*p* is the failure rate Scout measured. For `codes` and `quote` (p = 5/50 = 0.1), N = 29 and an unchanged test would
pass all 29 with probability 0.9^29 ≈ 4.7%, so 0/29 gives 95.3% confidence. For `pricing` (p = 0.52) and `report`
(p = 0.48) the formula gives fewer than 20, so the minimum of 20 applies. Code and tests:
`agents/src/gatekeeper.ts`, `agents/test/gatekeeper.test.ts`.

## Tools used

- **Claude Code** built the agent pipeline in `agents/` (Scout, Diagnostician, Fixer, Gatekeeper, receipts, night
  shift, morning report), the flaky `target-repo/`, and wrote this README.
- **Tirion**: planned for the SonarQube issue fixes on `main`; not in the repo yet.
- **Google Gemini** (`gemini-3.5-flash-lite`) through Omega for the two LLM agents.
- **SonarQube Cloud** for the quality gate; **GitHub CLI** for the PRs.

## SonarQube Cloud

Project: [themaheshrm_flakehunter](https://sonarcloud.io/project/overview?id=themaheshrm_flakehunter). Each receipt
links its PR analysis, e.g. [PR #4](https://sonarcloud.io/summary/new_code?id=themaheshrm_flakehunter&pullRequest=4).

## Also in this repo: the dashboard (demo data)

`/` (landing page) and `/app/` (dashboard) are a Vite + React UI with an optional FastAPI backend in `backend/`. They
are **not** connected to the agents yet: they show a scripted demo, and every preloaded value is labelled DEMO DATA.

```bash
npm install && npm run dev      # http://localhost:5173
```
