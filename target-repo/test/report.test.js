import { test } from "node:test";
import assert from "node:assert/strict";
import { listTables } from "../src/registry.js";

// FLAKY (test order): passes only when migrate.test.js happened to run first.
test("report lists the users table", () => {
  assert.ok(listTables().includes("users"));
});
