# FlakeHunter agents (Omega)

Step B: **Scout**, a durable Omega workflow that reruns `../target-repo`'s real test suite N times in a shuffled
file order and records pass/fail for every test in every rerun. Nothing is simulated: each rerun spawns
`node --test` on the target repo.

## Run

```bash
cd agents
npm install
npm start                 # resumes the active run if there is one, else starts a new one (50 reruns)
npm start -- --runs 20    # rerun count for a new run (or set "reruns" in scout.config.json)
npm start -- --new        # forget the active run and start a new one
npm test                  # unit tests (parser, log, summary, shuffle) + integration tests against target-repo
npm run typecheck
```

Requires Node 22.18+ (TypeScript runs directly through Node's type stripping).

Output in `agents/runs/`:

- `<run-id>.jsonl`: one `test` line per test per rerun (status, duration, error, rerun start/finish timestamps), then
  one `rerun` commit line per rerun (seed, file order, exit code, counts). Append-only.
- `<run-id>-summary.json`: failure rate, pass/fail counts, failed rerun numbers and sample errors per test, classed
  `flaky` / `failing` / `stable` / `skipped`.
- `active-run.json`: which run `npm start` continues; removed when a run finishes.

## Kill / restart test

1. `npm start` and wait for a few `rerun k/50` lines.
2. Kill it: press Ctrl+C, or kill it hard from another terminal (`taskkill /F /IM node.exe` kills every Node process; or use Task Manager).
3. `npm start` again. The first line is
   `[scout] RESUMED from checkpoint workflow_checkpoint_… (run …, k/50 reruns completed, …)`.
   That id is the last `checkpoint … saved` line printed before the kill.
4. When it finishes, the summary should show `50/50 reruns`. Each rerun number has exactly one `"type":"rerun"`
   line that counts.

If the kill lands mid-rerun, that rerun is executed again after the restart. Its half-written attempt has no commit
line and is ignored. If the kill lands after a rerun was logged but before Omega saved its checkpoint, the rerun
also runs again, and the later attempt wins (`committedReruns` in `src/runlog.ts`).

## How it uses Omega (`@future-agi/omega-core` / `@future-agi/omega-sdk` 1.9.0)

All APIs were read from the type definitions shipped in `node_modules/@future-agi/*/dist/*.d.ts` and the SDK
README, then checked with small probe scripts before use.

| API | From | Found in | Used for |
|---|---|---|---|
| `createOmega({ tools })` | omega-sdk | `omega-sdk/dist/index.d.ts`, `omega-core/dist/framework.d.ts` | the app that runs the workflow |
| `tool({ name, inputSchema, returnsCommand, annotations, execute })` | omega-sdk | `framework.d.ts` (`tool`), `types.d.ts` (`ToolDefinition`) | the `scout_rerun` tool: one real test run |
| `defineWorkflow`, `inputStep`, `toolStep`, `outputStep`, `workflowEdge` | omega-core `/framework` | `framework.d.ts` | the graph `in → rerun → out` |
| `workflowLoopEdge(src, tgt, { until, maxPasses })` | omega-core | `workflow-loop-graph.d.ts` | `rerun → rerun` loop, one pass per rerun |
| workflow `state.channels` + tool `omegaCommand.update` + `inputFrom: "state"` | omega-core | `workflow.d.ts` (`AgentWorkflow.state`), `workflow-command.d.ts`, `framework.d.ts` | the completed-rerun counter lives in the checkpoint, not in process memory |
| `FileWorkflowRunStore` | omega-core | `workflow-runs.d.ts` | durable on-disk run and checkpoint store |
| `createWorkflowCheckpointer({ store, durability: "sync" })` | omega-core | `workflow-thread-checkpointer.d.ts` | writes every `after_superstep` checkpoint before the next rerun |
| `app.runWorkflow(wf, input, { threadId, checkpointer, maxSupersteps, onEvent })` | omega-core | `framework.d.ts` (`OmegaWorkflowRunOptions.threadId`) | the same `threadId` resumes a run stopped mid-way from its last checkpoint |
| `app.getWorkflowState(threadId, { checkpointer })` | omega-core | `framework.d.ts`, `workflow-state-history.d.ts` | reads the last checkpoint id and state to log `RESUMED from checkpoint <id>` |

Not used: `defineHarness` / `defineAgentProcess` (the governed-process API). The workflow runner's checkpoint and
resume model fits "one checkpoint per rerun" directly.

## Things worth knowing

- **Omega store location.** `FileWorkflowRunStore` takes a lock by renaming a file, and OneDrive's sync blocked those
  renames with `EPERM` in 2 of 3 runs here. So the store defaults to `~/.flakehunter/omega-store/scout-runs.json`,
  outside OneDrive. Set `OMEGA_STORE_DIR` to change it. `runs/` stays in the repo.
- **Warning `OMEGA_WORKFLOW_TOOL_JOURNAL_ABSENT`.** This is expected. Without a tool journal, Omega re-runs an
  interrupted tool step on resume, which is the behaviour Scout wants: a rerun cut off by a kill is run again.
- **Shuffling.** Node's runner sorts files when they share one process (`--experimental-test-isolation=none`), and
  Node 22 has no shuffle flag. So Scout writes a temporary entry module that `import()`s the test files in a seeded
  random order. The seed comes from the run id and rerun number, so a rerun re-executed after a crash uses the same
  order. Order inside a file is not shuffled.
- **Step limit.** The runner's default `maxSupersteps` is 64. Scout passes N + 4, and the loop edge caps N at 1000.

## target-repo

The 4 flaky tests are deliberate, and the cause of each is commented in its file:

| Test | Cause |
|---|---|
| `pricing.test.js > book costs its catalog price` | shared state: `applyCoupon` mutates a module-level cache; fails when `coupon.test.js` loads first |
| `report.test.js > report lists the users table` | test order: passes only when `migrate.test.js` ran first |
| `quote.test.js > quote arrives within 22 ms` | timing: 0–25 ms latency against a 22 ms timeout |
| `codes.test.js > generated code has exactly 3 digits` | randomness: codes under 100 are not zero-padded |

The other 9 tests are stable.
