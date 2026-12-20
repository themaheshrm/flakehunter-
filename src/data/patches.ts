import type { FileChange, FlakyTest, RootCause } from "@/types";

/**
 * Patch templates used by the scripted simulation and the demo dataset.
 * Each root cause has an "original" source, a "draft" patch (an earlier attempt
 * that is functionally correct but trips a quality rule, or is incomplete) and a
 * "final" patch. Diffs shown in the UI are computed from these texts.
 */
interface PatchTemplate {
  language: string;
  files: (t: FlakyTest) => { path: string; before: string; draft: string; final: string }[];
  draftSummary: string;
  finalSummary: string;
  /** SonarQube finding reported against the draft, fed back to the Fixer. */
  draftIssue: { rule: string; message: string; severity: "MAJOR" | "CRITICAL" | "MINOR"; file: number; line: number };
}

const fnName = (t: FlakyTest) => t.name.split("::").pop() ?? t.name;

const TEMPLATES: Record<RootCause, PatchTemplate> = {
  shared_state: {
    language: "python",
    draftSummary: "Return a copy from apply_coupon() and reset the price cache between tests.",
    finalSummary: "Stop apply_coupon() mutating the cached Product; reset the module cache with an autouse fixture.",
    draftIssue: { rule: "python:S1172", message: 'Remove the unused function parameter "request".', severity: "MAJOR", file: 1, line: 6 },
    files: () => [
      {
        path: "app/pricing.py",
        before: `from app.catalog import Product, fetch_product

_PRICE_CACHE: dict[str, Product] = {}


def get_product(sku: str) -> Product:
    if sku not in _PRICE_CACHE:
        _PRICE_CACHE[sku] = fetch_product(sku)
    return _PRICE_CACHE[sku]


def apply_coupon(sku: str, percent: int) -> Product:
    product = get_product(sku)
    product.price = round(product.price * (100 - percent) / 100, 2)
    return product


def clear_cache() -> None:
    _PRICE_CACHE.clear()
`,
        draft: `from dataclasses import replace

from app.catalog import Product, fetch_product

_PRICE_CACHE: dict[str, Product] = {}


def get_product(sku: str) -> Product:
    if sku not in _PRICE_CACHE:
        _PRICE_CACHE[sku] = fetch_product(sku)
    return _PRICE_CACHE[sku]


def apply_coupon(sku: str, percent: int) -> Product:
    product = get_product(sku)
    discounted = round(product.price * (100 - percent) / 100, 2)
    return replace(product, price=discounted)


def clear_cache() -> None:
    _PRICE_CACHE.clear()
`,
        final: `from dataclasses import replace

from app.catalog import Product, fetch_product

_PRICE_CACHE: dict[str, Product] = {}


def get_product(sku: str) -> Product:
    if sku not in _PRICE_CACHE:
        _PRICE_CACHE[sku] = fetch_product(sku)
    return _PRICE_CACHE[sku]


def apply_coupon(sku: str, percent: int) -> Product:
    product = get_product(sku)
    discounted = round(product.price * (100 - percent) / 100, 2)
    return replace(product, price=discounted)


def clear_cache() -> None:
    _PRICE_CACHE.clear()
`,
      },
      {
        path: "tests/conftest.py",
        before: `import pytest

from app.db import make_session


@pytest.fixture
def session():
    with make_session() as s:
        yield s
`,
        draft: `import pytest

from app import pricing
from app.db import make_session


@pytest.fixture(autouse=True)
def _reset_price_cache(request):
    pricing.clear_cache()
    yield
    pricing.clear_cache()


@pytest.fixture
def session():
    with make_session() as s:
        yield s
`,
        final: `import pytest

from app import pricing
from app.db import make_session


@pytest.fixture(autouse=True)
def _reset_price_cache():
    pricing.clear_cache()
    yield
    pricing.clear_cache()


@pytest.fixture
def session():
    with make_session() as s:
        yield s
`,
      },
    ],
  },
  test_order: {
    language: "python",
    draftSummary: "Isolate the settings override with monkeypatch.",
    finalSummary: "Replace global settings mutation with a monkeypatched, test-scoped override.",
    draftIssue: { rule: "python:S1481", message: 'Remove the unused local variable "previous".', severity: "MINOR", file: 0, line: 8 },
    files: (t) => [
      {
        path: t.file,
        before: `from app import settings
from app.ledger import post_entry


def ${fnName(t)}():
    settings.CURRENCY = "EUR"
    entry = post_entry(amount=1200)
    assert entry.currency == "EUR"
    assert entry.amount_minor == 120000
`,
        draft: `from app import settings
from app.ledger import post_entry


def ${fnName(t)}(monkeypatch):
    previous = settings.CURRENCY
    monkeypatch.setattr(settings, "CURRENCY", "EUR")
    entry = post_entry(amount=1200)
    assert entry.currency == "EUR"
    assert entry.amount_minor == 120000
`,
        final: `from app import settings
from app.ledger import post_entry


def ${fnName(t)}(monkeypatch):
    monkeypatch.setattr(settings, "CURRENCY", "EUR")
    entry = post_entry(amount=1200)
    assert entry.currency == "EUR"
    assert entry.amount_minor == 120000
`,
      },
    ],
  },
  network: {
    language: "python",
    draftSummary: "Raise the HTTP timeout and add a retry around the webhook call.",
    finalSummary: "Stub the outbound webhook with a local responder so the test makes no real network calls.",
    draftIssue: { rule: "python:S5754", message: "Specify an exception class to catch or reraise the exception.", severity: "CRITICAL", file: 0, line: 11 },
    files: (t) => [
      {
        path: t.file,
        before: `import requests

from app.webhooks import deliver


def ${fnName(t)}():
    event = {"id": "evt_1", "type": "invoice.paid"}
    result = deliver("https://hooks.example.test/receiver", event, timeout=2)
    assert result.status_code == 200
    assert result.attempts == 1
`,
        draft: `import requests

from app.webhooks import deliver


def ${fnName(t)}():
    event = {"id": "evt_1", "type": "invoice.paid"}
    for _ in range(3):
        try:
            result = deliver("https://hooks.example.test/receiver", event, timeout=10)
            break
        except:
            continue
    assert result.status_code == 200
`,
        final: `import responses

from app.webhooks import deliver


@responses.activate
def ${fnName(t)}():
    responses.post("https://hooks.example.test/receiver", status=200)
    event = {"id": "evt_1", "type": "invoice.paid"}
    result = deliver("https://hooks.example.test/receiver", event, timeout=2)
    assert result.status_code == 200
    assert result.attempts == 1
`,
      },
    ],
  },
  external_service: {
    language: "python",
    draftSummary: "Wait for the Redis container before running the assertion.",
    finalSummary: "Replace the live Redis dependency with fakeredis in the test fixture.",
    draftIssue: { rule: "python:S1192", message: 'Define a constant instead of duplicating this literal "redis://localhost:6379" 3 times.', severity: "MINOR", file: 0, line: 7 },
    files: (t) => [
      {
        path: t.file,
        before: `import redis

from app.rate_limit import RateLimiter


def ${fnName(t)}():
    client = redis.Redis.from_url("redis://localhost:6379")
    limiter = RateLimiter(client, limit=3, window_s=60)
    assert all(limiter.allow("user-1") for _ in range(3))
    assert not limiter.allow("user-1")
`,
        draft: `import time

import redis

from app.rate_limit import RateLimiter


def ${fnName(t)}():
    client = redis.Redis.from_url("redis://localhost:6379")
    while not client.ping():
        time.sleep(0.5)
    limiter = RateLimiter(client, limit=3, window_s=60)
    assert all(limiter.allow("user-1") for _ in range(3))
    assert not limiter.allow("user-1")
`,
        final: `import fakeredis

from app.rate_limit import RateLimiter


def ${fnName(t)}():
    client = fakeredis.FakeRedis()
    limiter = RateLimiter(client, limit=3, window_s=60)
    assert all(limiter.allow("user-1") for _ in range(3))
    assert not limiter.allow("user-1")
`,
      },
    ],
  },
  race_condition: {
    language: "typescript",
    draftSummary: "Await the save promise before asserting.",
    finalSummary: "Await both concurrent writes and assert on the settled store state.",
    draftIssue: { rule: "typescript:S4123", message: 'Unexpected "await" of a non-Promise value.', severity: "MAJOR", file: 0, line: 9 },
    files: (t) => [
      {
        path: t.file,
        before: `import { describe, expect, it } from "vitest";
import { createDraftStore } from "../src/drafts";

describe("draft autosave", () => {
  it("${fnName(t)}", async () => {
    const store = createDraftStore();
    store.save({ id: "d1", body: "first" });
    store.save({ id: "d1", body: "second" });
    expect(store.get("d1")?.body).toBe("second");
  });
});
`,
        draft: `import { describe, expect, it } from "vitest";
import { createDraftStore } from "../src/drafts";

describe("draft autosave", () => {
  it("${fnName(t)}", async () => {
    const store = createDraftStore();
    store.save({ id: "d1", body: "first" });
    await store.save({ id: "d1", body: "second" });
    expect(await store.get("d1")?.body).toBe("second");
  });
});
`,
        final: `import { describe, expect, it } from "vitest";
import { createDraftStore } from "../src/drafts";

describe("draft autosave", () => {
  it("${fnName(t)}", async () => {
    const store = createDraftStore();
    await Promise.all([
      store.save({ id: "d1", body: "first", revision: 1 }),
      store.save({ id: "d1", body: "second", revision: 2 }),
    ]);
    expect(store.get("d1")?.body).toBe("second");
  });
});
`,
      },
    ],
  },
  timing: {
    language: "typescript",
    draftSummary: "Increase the wait before asserting the toast is dismissed.",
    finalSummary: "Use fake timers and advance the clock deterministically instead of real sleeps.",
    draftIssue: { rule: "typescript:S109", message: "No magic number: 4500.", severity: "MINOR", file: 0, line: 9 },
    files: (t) => [
      {
        path: t.file,
        before: `import { expect, it } from "vitest";
import { showToast, visibleToasts } from "../src/toast";

it("${fnName(t)}", async () => {
  showToast("Saved", { durationMs: 3000 });
  expect(visibleToasts()).toHaveLength(1);
  await new Promise((r) => setTimeout(r, 3050));
  expect(visibleToasts()).toHaveLength(0);
});
`,
        draft: `import { expect, it } from "vitest";
import { showToast, visibleToasts } from "../src/toast";

it("${fnName(t)}", async () => {
  showToast("Saved", { durationMs: 3000 });
  expect(visibleToasts()).toHaveLength(1);
  await new Promise((r) => setTimeout(r, 4500));
  expect(visibleToasts()).toHaveLength(0);
});
`,
        final: `import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { showToast, visibleToasts } from "../src/toast";

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

it("${fnName(t)}", () => {
  showToast("Saved", { durationMs: 3000 });
  expect(visibleToasts()).toHaveLength(1);
  vi.advanceTimersByTime(3000);
  expect(visibleToasts()).toHaveLength(0);
});
`,
      },
    ],
  },
  randomness: {
    language: "typescript",
    draftSummary: "Clamp generated quantities to a positive range.",
    finalSummary: "Seed the data factory so generated fixtures are reproducible.",
    draftIssue: { rule: "typescript:S2245", message: "Make sure that using this pseudorandom number generator is safe here.", severity: "MINOR", file: 0, line: 6 },
    files: (t) => [
      {
        path: t.file,
        before: `import { expect, it } from "vitest";
import { buildOrder } from "./factories";
import { orderTotal } from "../src/orders";

it("${fnName(t)}", () => {
  const order = buildOrder();
  expect(orderTotal(order)).toBeGreaterThan(0);
});
`,
        draft: `import { expect, it } from "vitest";
import { buildOrder } from "./factories";
import { orderTotal } from "../src/orders";

it("${fnName(t)}", () => {
  const order = buildOrder({ quantity: Math.max(1, Math.floor(Math.random() * 5)) });
  expect(orderTotal(order)).toBeGreaterThan(0);
});
`,
        final: `import { expect, it } from "vitest";
import { buildOrder, seedFactories } from "./factories";
import { orderTotal } from "../src/orders";

it("${fnName(t)}", () => {
  seedFactories(20240611);
  const order = buildOrder();
  expect(orderTotal(order)).toBeGreaterThan(0);
});
`,
      },
    ],
  },
};

export function patchTemplate(rootCause: RootCause) {
  return TEMPLATES[rootCause];
}

/** Files for a given attempt. The last attempt of a successful run uses the final patch. */
export function patchFiles(test: FlakyTest, variant: "draft" | "final"): FileChange[] {
  const tpl = TEMPLATES[test.rootCause];
  return tpl.files(test).map((f) => ({
    path: f.path,
    language: tpl.language,
    before: f.before,
    after: variant === "final" ? f.final : f.draft,
  }));
}
