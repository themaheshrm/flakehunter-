import { test } from "node:test";
import assert from "node:assert/strict";
import { applyCoupon } from "../src/pricing.js";

test("coupon takes 50% off a book", () => {
  assert.equal(applyCoupon("book", 50), 6);
});
