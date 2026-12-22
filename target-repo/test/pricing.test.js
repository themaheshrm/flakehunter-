import { test } from "node:test";
import assert from "node:assert/strict";
import { getPrice } from "../src/pricing.js";

// FLAKY (shared state): fails when coupon.test.js ran earlier in the same process,
// because applyCoupon() mutated the module-level price cache.
test("book costs its catalog price", () => {
  assert.equal(getPrice("book"), 12);
});

test("unknown sku throws", () => {
  assert.throws(() => getPrice("nope"), /unknown sku/);
});
