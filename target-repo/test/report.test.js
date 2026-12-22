import { test } from "node:test";
import assert from "node:assert/strict";
import { listTables, migrate } from "../src/registry.js";

test("report lists the users table", () => {
  migrate();
  assert.ok(listTables().includes("users"));
});
