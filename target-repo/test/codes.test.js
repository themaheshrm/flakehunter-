import { test } from "node:test";
import assert from "node:assert/strict";
import { generateCode } from "../src/codes.js";

// FLAKY (randomness): generateCode() is not zero-padded, so about 1 run in 10 gets a short code.
test("generated code has exactly 3 digits", () => {
  assert.match(generateCode(), /^\d{3}$/);
});

test("generated code is numeric", () => {
  assert.match(generateCode(), /^\d+$/);
});
