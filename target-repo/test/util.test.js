import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { add, clamp, slugify, chunk } from "../src/util.js";

describe("util", () => {
  test("add sums two numbers", () => assert.equal(add(2, 3), 5));
  test("clamp keeps values in range", () => {
    assert.equal(clamp(15, 0, 10), 10);
    assert.equal(clamp(-1, 0, 10), 0);
    assert.equal(clamp(5, 0, 10), 5);
  });
  test("slugify makes url-safe slugs", () => assert.equal(slugify("  Hello, Flaky World! "), "hello-flaky-world"));
  test("chunk splits arrays", () => assert.deepEqual(chunk([1, 2, 3, 4, 5], 2), [[1, 2], [3, 4], [5]]));
});
