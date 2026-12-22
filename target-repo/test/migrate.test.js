import { test } from "node:test";
import assert from "node:assert/strict";
import { migrate } from "../src/registry.js";

test("migrate creates two tables", () => {
  assert.equal(migrate(), 2);
});
