/**
 * DEMO DATA. Everything in this file is sample data for the preloaded
 * demonstration. Records are tagged `source: "demo"` and the UI labels them.
 *
 * Fix / PR / execution records are not hand-written: they are produced by
 * running the same simulation engine the app uses live, so that every number
 * shown (attempts, runs, failures, cost, checkpoints) is internally consistent.
 */
import type {
  ActivityEvent,
  AppNotification,
  DailyPoint,
  Evidence,
  Execution,
  Fix,
  FlakyTest,
  PullRequest,
  Repository,
  RootCause,
  ScenarioKind,
  Severity,
  TestDependency,
  TestRun,
  TestStatus,
} from "@/types";
import { createRng, hashString } from "@/lib/rng";
import { ROOT_CAUSES } from "@/lib/domain";
import { advance, createExecution, type EngineConfig } from "@/state/engine";
import { materialize } from "@/state/results";

const DAY = 86_400_000;
export const DEMO_REPO_ID = "repo_flaky_demo_app";
export const DEMO_TEST_ID = "t_cart_discount";
export const DEMO_MODEL = "claude-sonnet-5-5";

export interface AppData {
  repos: Repository[];
  tests: FlakyTest[];
  fixes: Fix[];
  prs: PullRequest[];
  executions: Execution[];
  activity: ActivityEvent[];
  notifications: AppNotification[];
}

const iso = (t: number) => new Date(t).toISOString();

function repo(now: number, r: Partial<Repository> & Pick<Repository, "id" | "owner" | "name" | "language" | "description" | "totalTests" | "testFramework">): Repository {
  return {
    fullName: `${r.owner}/${r.name}`,
    url: `https://github.com/${r.owner}/${r.name}`,
    defaultBranch: "main",
    branches: ["main", "develop", "release/2.4"],
    selectedBranch: "main",
    source: "demo",
    flakyCount: 0,
    healthScore: null,
    lastScanAt: iso(now - 3 * 3_600_000),
    lastScanStatus: "flaky_found",
    addedAt: iso(now - 41 * DAY),
    ...r,
  };
}

interface TestSeed {
  id: string;
  repoId: string;
  name: string;
  file: string;
  suite: string;
  rootCause: RootCause;
  severity: Severity;
  status: TestStatus;
  executions: number;
  failures: number;
  confidence: number;
  errorSignature: string;
  evidence?: Evidence[];
  dependencies?: TestDependency[];
  detectedDaysAgo: number;
}

const GENERIC_EVIDENCE: Record<RootCause, (s: TestSeed) => Evidence[]> = {
  shared_state: (s) => [
    { kind: "correlation", title: "Fails only after a state-mutating test", detail: `Every failure of ${s.suite} occurred after a test that mutates a module-level cache in the same worker.`, },
    { kind: "statistic", title: "Isolation run is stable", detail: "Running the test alone (100×, -p no:randomly) produced 0 failures." },
  ],
  test_order: (s) => [
    { kind: "correlation", title: "Order-dependent outcome", detail: `${s.suite} fails when executed after tests that modify global settings; passes in file order.` },
    { kind: "statistic", title: "Bisected to a single predecessor", detail: "Order bisection narrowed the polluter to one test in 6 steps." },
  ],
  network: () => [
    { kind: "pattern", title: "Latency-correlated failures", detail: "Failures coincide with outbound request latency above 1.8s; all failures are ReadTimeout." },
    { kind: "log", title: "Real outbound traffic during tests", detail: "Socket audit shows connections to hooks.example.test:443 during the test." },
  ],
  external_service: () => [
    { kind: "pattern", title: "Fails when Redis container is cold", detail: "Failures cluster in the first 40s after CI service containers start." },
    { kind: "log", title: "ConnectionError on first command", detail: "redis.exceptions.ConnectionError: Error 111 connecting to localhost:6379." },
  ],
  race_condition: (s) => [
    { kind: "pattern", title: "Unawaited concurrent writes", detail: `${s.suite} issues two writes without awaiting; the assertion races the second write.` },
    { kind: "statistic", title: "Failure rate scales with load", detail: "Flake rate rose from 2% to 9% when run with 8 parallel workers." },
  ],
  timing: () => [
    { kind: "pattern", title: "Real-time sleep near deadline", detail: "Test sleeps 3050ms for a 3000ms timer — a 50ms margin that CI scheduling jitter regularly exceeds." },
    { kind: "statistic", title: "Failures correlate with slow runners", detail: "All failures occurred on runners with >85% CPU utilisation." },
  ],
  randomness: () => [
    { kind: "pattern", title: "Unseeded fixture data", detail: "Order factory draws quantity from Math.random(); quantity 0 produces a zero total." },
    { kind: "statistic", title: "Failure matches value distribution", detail: "Observed 1 in ~25 failure rate matches P(quantity = 0) for the factory range." },
  ],
};

const GENERIC_DEPS: Record<RootCause, TestDependency[]> = {
  shared_state: [{ name: "app/pricing.py::_PRICE_CACHE", relation: "shares_state", detail: "Module-level dict shared across tests in a worker" }],
  test_order: [{ name: "app.settings.CURRENCY", relation: "shares_state", detail: "Global mutated without restoration" }],
  network: [{ name: "hooks.example.test", relation: "network", detail: "Real HTTPS endpoint reached during test" }],
  external_service: [{ name: "redis://localhost:6379", relation: "network", detail: "CI service container" }],
  race_condition: [{ name: "src/drafts.ts::createDraftStore", relation: "imports", detail: "Async save queue" }],
  timing: [{ name: "src/toast.ts::scheduleDismiss", relation: "imports", detail: "setTimeout-based dismissal" }],
  randomness: [{ name: "tests/factories.ts::buildOrder", relation: "fixture", detail: "Unseeded data factory" }],
};

const TEST_SEEDS: TestSeed[] = [
  {
    id: DEMO_TEST_ID,
    repoId: DEMO_REPO_ID,
    name: "tests/test_cart.py::test_cart_total_applies_discount",
    file: "tests/test_cart.py",
    suite: "test_cart_total_applies_discount",
    rootCause: "shared_state",
    severity: "critical",
    status: "detected",
    executions: 100,
    failures: 7,
    confidence: 0.94,
    errorSignature: "AssertionError: assert 90.0 == 100.0",
    detectedDaysAgo: 2,
    evidence: [
      {
        kind: "correlation",
        title: "All 7 failures follow test_apply_coupon_updates_price",
        detail: "apply_coupon() mutates the Product held in the module-level _PRICE_CACHE, so a later test reads a discounted price.",
        code: "def apply_coupon(sku, percent):\n    product = get_product(sku)          # cached object\n    product.price = round(product.price * (100 - percent) / 100, 2)  # mutates cache",
      },
      { kind: "statistic", title: "Isolation run is stable", detail: "100 isolated executions (pytest -p no:randomly -k test_cart_total) produced 0 failures." },
      { kind: "statistic", title: "Same-worker co-location", detail: "In 7/7 failures the polluting test ran earlier on the same xdist worker; 0/93 passes had that ordering." },
      { kind: "log", title: "Failure trace", detail: "Expected 100.0 for sku SKU-1001 with no coupon; observed 90.0 (10% coupon from a previous test).", code: "E       assert 90.0 == 100.0\nE        +  where 90.0 = <Cart items=1>.total()\ntests/test_cart.py:18: AssertionError" },
    ],
    dependencies: [
      { name: "app/pricing.py::_PRICE_CACHE", relation: "shares_state", detail: "Module-level cache reused across tests in the same worker" },
      { name: "tests/test_coupons.py::test_apply_coupon_updates_price", relation: "runs_before", detail: "Polluter — mutates cached Product.price" },
      { name: "app/catalog.py::fetch_product", relation: "imports", detail: "Populates the cache" },
      { name: "tests/conftest.py::session", relation: "fixture", detail: "DB session fixture (not implicated)" },
    ],
  },
  { id: "t_ledger_currency", repoId: DEMO_REPO_ID, name: "tests/test_ledger.py::test_post_entry_uses_configured_currency", file: "tests/test_ledger.py", suite: "test_post_entry_uses_configured_currency", rootCause: "test_order", severity: "high", status: "detected", executions: 120, failures: 5, confidence: 0.88, errorSignature: "AssertionError: assert 'USD' == 'EUR'", detectedDaysAgo: 1 },
  { id: "t_rate_limit", repoId: DEMO_REPO_ID, name: "tests/test_rate_limit.py::test_limiter_blocks_after_quota", file: "tests/test_rate_limit.py", suite: "test_limiter_blocks_after_quota", rootCause: "external_service", severity: "medium", status: "detected", executions: 160, failures: 6, confidence: 0.81, errorSignature: "redis.exceptions.ConnectionError: Error 111", detectedDaysAgo: 4 },

  { id: "t_bulk_price", repoId: "repo_payments", name: "tests/test_pricing.py::test_bulk_price_lookup", file: "tests/test_pricing.py", suite: "test_bulk_price_lookup", rootCause: "shared_state", severity: "high", status: "detected", executions: 200, failures: 9, confidence: 0.9, errorSignature: "AssertionError: assert 45.0 == 50.0", detectedDaysAgo: 12 },
  { id: "t_webhook_retry", repoId: "repo_payments", name: "tests/integration/test_webhooks.py::test_webhook_delivery_succeeds", file: "tests/integration/test_webhooks.py", suite: "test_webhook_delivery_succeeds", rootCause: "network", severity: "high", status: "detected", executions: 180, failures: 11, confidence: 0.77, errorSignature: "requests.exceptions.ReadTimeout: HTTPSConnectionPool(read timeout=2)", detectedDaysAgo: 9 },
  { id: "t_fx_settings", repoId: "repo_payments", name: "tests/test_fx.py::test_convert_uses_default_currency", file: "tests/test_fx.py", suite: "test_convert_uses_default_currency", rootCause: "test_order", severity: "medium", status: "detected", executions: 140, failures: 4, confidence: 0.86, errorSignature: "AssertionError: assert 'GBP' == 'EUR'", detectedDaysAgo: 18 },
  { id: "t_refund_settle", repoId: "repo_payments", name: "tests/test_refunds.py::test_refund_settles_within_window", file: "tests/test_refunds.py", suite: "test_refund_settles_within_window", rootCause: "external_service", severity: "low", status: "quarantined", executions: 90, failures: 3, confidence: 0.72, errorSignature: "TimeoutError: settlement queue did not drain", detectedDaysAgo: 26 },

  { id: "t_draft_autosave", repoId: "repo_checkout", name: "src/__tests__/drafts.test.ts::keeps the latest concurrent save", file: "src/__tests__/drafts.test.ts", suite: "keeps the latest concurrent save", rootCause: "race_condition", severity: "high", status: "detected", executions: 240, failures: 14, confidence: 0.91, errorSignature: "AssertionError: expected 'first' to be 'second'", detectedDaysAgo: 15 },
  { id: "t_toast_dismiss", repoId: "repo_checkout", name: "src/__tests__/toast.test.ts::dismisses toast after duration", file: "src/__tests__/toast.test.ts", suite: "dismisses toast after duration", rootCause: "timing", severity: "medium", status: "investigating", executions: 150, failures: 8, confidence: 0.84, errorSignature: "AssertionError: expected [ …(1) ] to have a length of +0 but got 1", detectedDaysAgo: 3 },
  { id: "t_order_total", repoId: "repo_checkout", name: "src/__tests__/orders.test.ts::computes positive order total", file: "src/__tests__/orders.test.ts", suite: "computes positive order total", rootCause: "randomness", severity: "low", status: "detected", executions: 300, failures: 12, confidence: 0.89, errorSignature: "AssertionError: expected 0 to be greater than 0", detectedDaysAgo: 6 },

  { id: "t_queue_ack", repoId: "repo_notify", name: "test/queue.test.ts::acks message once processed", file: "test/queue.test.ts", suite: "acks message once processed", rootCause: "race_condition", severity: "critical", status: "detected", executions: 210, failures: 17, confidence: 0.87, errorSignature: "AssertionError: expected 2 to equal 1 (ack count)", detectedDaysAgo: 1 },
  { id: "t_digest_timing", repoId: "repo_notify", name: "test/digest.test.ts::sends digest at scheduled time", file: "test/digest.test.ts", suite: "sends digest at scheduled time", rootCause: "timing", severity: "medium", status: "detected", executions: 130, failures: 5, confidence: 0.8, errorSignature: "AssertionError: expected spy to be called once, but got 0 times", detectedDaysAgo: 7 },
  { id: "t_retry_jitter", repoId: "repo_notify", name: "test/retry.test.ts::backoff stays within bounds", file: "test/retry.test.ts", suite: "backoff stays within bounds", rootCause: "randomness", severity: "low", status: "quarantined", executions: 400, failures: 6, confidence: 0.83, errorSignature: "AssertionError: expected 3104 to be less than or equal to 3000", detectedDaysAgo: 33 },
];

function buildHistory(seed: TestSeed, now: number): DailyPoint[] {
  const rng = createRng(hashString(seed.id + "h"));
  const rate = seed.failures / seed.executions;
  return Array.from({ length: 30 }, (_, i) => {
    const day = new Date(now - (29 - i) * DAY);
    const runs = 6 + Math.floor(rng() * 14);
    const active = i >= 29 - Math.max(seed.detectedDaysAgo + 10, 14);
    const failures = active ? Array.from({ length: runs }, () => (rng() < rate * 1.1 ? 1 : 0) as number).reduce((a, b) => a + b, 0) : 0;
    return { date: day.toISOString().slice(0, 10), runs, failures };
  });
}

function buildRecentRuns(seed: TestSeed, now: number): TestRun[] {
  const rng = createRng(hashString(seed.id + "r"));
  const rate = seed.failures / seed.executions;
  const polluter =
    seed.dependencies?.find((d) => d.relation === "runs_before")?.name.split("::").pop() ??
    (seed.rootCause === "shared_state" || seed.rootCause === "test_order" ? "test_settings_override" : undefined);
  const neighbours = ["test_cart_empty_total", "test_checkout_flow", "test_add_item", "test_remove_item", "test_tax_rounding"];
  return Array.from({ length: 48 }, (_, i) => {
    const fail = rng() < Math.max(rate * 1.6, 0.06);
    const base = seed.rootCause === "network" || seed.rootCause === "external_service" ? 820 : seed.rootCause === "timing" ? 3100 : 140;
    return {
      index: i + 1,
      outcome: fail ? "fail" : "pass",
      durationMs: Math.round(base * (0.7 + rng() * 0.8) + (fail && seed.rootCause === "network" ? 2000 : 0)),
      at: iso(now - (48 - i) * 47 * 60_000),
      orderPosition: 1 + Math.floor(rng() * 220),
      worker: `gw${Math.floor(rng() * 4)}`,
      precededBy: fail && polluter ? polluter : neighbours[Math.floor(rng() * neighbours.length)],
      error: fail ? seed.errorSignature : undefined,
    } satisfies TestRun;
  });
}

function buildTest(seed: TestSeed, now: number): FlakyTest {
  return {
    id: seed.id,
    repoId: seed.repoId,
    name: seed.name,
    file: seed.file,
    suite: seed.suite,
    rootCause: seed.rootCause,
    confidence: seed.confidence,
    severity: seed.severity,
    status: seed.status,
    executions: seed.executions,
    failures: seed.failures,
    firstDetectedAt: iso(now - (seed.detectedDaysAgo + 6) * DAY),
    lastDetectedAt: iso(now - seed.detectedDaysAgo * DAY + 3_600_000),
    errorSignature: seed.errorSignature,
    history: buildHistory(seed, now),
    recentRuns: buildRecentRuns(seed, now),
    evidence: seed.evidence ?? GENERIC_EVIDENCE[seed.rootCause](seed),
    dependencies: seed.dependencies ?? GENERIC_DEPS[seed.rootCause],
    source: "demo",
  };
}

/** Run the simulation engine to completion synchronously. */
export function runToCompletion(args: {
  id: string;
  test: FlakyTest;
  repo: Repository;
  scenario: ScenarioKind;
  config: EngineConfig;
  startAt: number;
  tickMs: number;
}): Execution {
  let t = args.startAt;
  let e = createExecution({ id: args.id, test: args.test, repo: args.repo, scenario: args.scenario, config: args.config, now: t });
  let guard = 0;
  while (e.status === "running" && guard++ < 2000) {
    t += args.tickMs;
    e = advance(e, { test: args.test, repo: args.repo, config: args.config, now: t, tickMs: args.tickMs });
  }
  return e;
}

export function buildDemoData(now: number, config: EngineConfig): AppData {
  const repos: Repository[] = [
    repo(now, { id: DEMO_REPO_ID, owner: "flakehunter-demo", name: "flaky-demo-app", language: "Python", description: "Sample shop backend with intentionally flaky tests — the FlakeHunter demo scenario.", totalTests: 248, testFramework: "pytest 8 + pytest-randomly + xdist", lastScanAt: iso(now - 2 * DAY), addedAt: iso(now - 6 * DAY) }),
    repo(now, { id: "repo_payments", owner: "flakehunter-demo", name: "payments-service", language: "Python", description: "Payment intents, refunds and webhook delivery.", totalTests: 1312, testFramework: "pytest 8 + xdist" }),
    repo(now, { id: "repo_checkout", owner: "flakehunter-demo", name: "checkout-web", language: "TypeScript", description: "Checkout front-end (React).", totalTests: 864, testFramework: "Vitest 3", lastScanAt: iso(now - 20 * 3_600_000) }),
    repo(now, { id: "repo_notify", owner: "flakehunter-demo", name: "notification-worker", language: "TypeScript", description: "Queue consumer for email and push notifications.", totalTests: 402, testFramework: "Vitest 3", lastScanAt: iso(now - 5 * 3_600_000) }),
  ];
  const repoById = Object.fromEntries(repos.map((r) => [r.id, r]));
  const tests = TEST_SEEDS.map((s) => buildTest(s, now));
  const testById = Object.fromEntries(tests.map((t) => [t.id, t]));

  const runs: { testId: string; scenario: ScenarioKind; daysAgo: number; pr: number }[] = [
    { testId: "t_fx_settings", scenario: "verifies_first_try", daysAgo: 16, pr: 311 },
    { testId: "t_draft_autosave", scenario: "verifies_first_try", daysAgo: 13, pr: 1287 },
    { testId: "t_bulk_price", scenario: "verifies_first_try", daysAgo: 10, pr: 318 },
    { testId: "t_webhook_retry", scenario: "exhausts_attempts", daysAgo: 8, pr: 0 },
    { testId: DEMO_TEST_ID, scenario: "verifies_after_feedback", daysAgo: 2, pr: 42 },
  ];

  const fixes: Fix[] = [];
  const prs: PullRequest[] = [];
  const executions: Execution[] = [];
  const activity: ActivityEvent[] = [];

  runs.forEach((r, i) => {
    const test = testById[r.testId];
    const rp = repoById[test.repoId];
    const exec = { ...runToCompletion({ id: `ex_${1038 + i}`, test, repo: rp, scenario: r.scenario, config, startAt: now - r.daysAgo * DAY, tickMs: 7_500 }), source: "demo" as const };
    const m = materialize({ exec, test, repo: rp, prNumber: r.pr, minValidationRuns: config.validationRuns, model: DEMO_MODEL, source: "demo" });
    if (m.pr) {
      if (r.daysAgo > 9) m.pr.status = "merged";
      prs.push(m.pr);
    }
    exec.resultFixId = m.fix.id;
    exec.resultPrId = m.pr?.id ?? null;
    executions.push(exec);
    fixes.push(m.fix);
    test.status = m.testStatus;
    m.activity.forEach((a, j) => activity.push({ ...a, id: `act_${i}_${j}` }));
  });

  // Scout detections for tests without fixes.
  tests
    .filter((t) => !runs.some((r) => r.testId === t.id))
    .forEach((t, i) =>
      activity.push({ id: `act_det_${i}`, at: t.lastDetectedAt, agent: "scout", title: "Scout discovered a flaky test", detail: `${t.name} — ${t.failures}/${t.executions} failures (${ROOT_CAUSES[t.rootCause].label})`, repoId: t.repoId, href: `/tests/${t.id}`, tone: "bad", source: "demo" }),
    );
  activity.sort((a, b) => b.at.localeCompare(a.at));

  for (const r of repos) {
    const rt = tests.filter((t) => t.repoId === r.id);
    r.flakyCount = rt.filter((t) => t.status !== "verified").length;
    const unresolvedFailRate = rt.filter((t) => t.status !== "verified").reduce((s, t) => s + t.failures / t.executions, 0);
    r.healthScore = Math.max(0, Math.round(100 - unresolvedFailRate * 220 - r.flakyCount * 3));
  }

  const notifications: AppNotification[] = [
    { id: "n1", at: iso(now - 2 * DAY + 3_000_000), title: "Proof receipt ready", detail: "PR #42 in flaky-demo-app is verified with evidence.", href: `/receipts/${fixes[fixes.length - 1].id}`, read: false, tone: "ok" },
    { id: "n2", at: iso(now - 1 * DAY), title: "New flaky test detected", detail: "acks message once processed — 17/210 failures in notification-worker.", href: "/tests/t_queue_ack", read: false, tone: "bad" },
    { id: "n3", at: iso(now - 8 * DAY + 3_000_000), title: "Needs human review", detail: "test_webhook_delivery_succeeds exhausted 3 repair attempts.", href: `/fixes/${fixes[3].id}`, read: true, tone: "warn" },
  ];

  return { repos, tests, fixes, prs, executions, activity, notifications };
}
