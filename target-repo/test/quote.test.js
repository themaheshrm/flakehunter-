import { test } from "node:test";
import assert from "node:assert/strict";
import { fetchQuote, withTimeout } from "../src/quote.js";

// FLAKY (timing): latency is 0-25 ms but the budget is 22 ms, so it times out roughly 1 run in 8.
test("quote arrives within 22 ms", async () => {
  const quote = await withTimeout(fetchQuote(), 22);
  assert.equal(quote.symbol, "FLK");
});

test("withTimeout rejects a promise that never settles", async () => {
  await assert.rejects(withTimeout(new Promise(() => {}), 5), /timed out/);
});
