import assert from "node:assert/strict";
import test from "node:test";
import { limitRunFeedback } from "../src/utils/limitRunFeedback.js";

test("run feedback includes only successful cases through the first failing case", () => {
  const result = limitRunFeedback({
    passed: 2,
    failed: 2,
    total: 4,
    results: [
      { status: "PASSED" },
      { status: "ACCEPTED" },
      { status: "WRONG_ANSWER", error: "first failure" },
      { status: "RUNTIME_ERROR", error: "later failure" },
    ],
  });

  assert.equal(result.passed, 2);
  assert.equal(result.failed, 1);
  assert.equal(result.results.length, 3);
  assert.equal(result.results[2].error, "first failure");
});

test("run feedback keeps successful output and limits aggregate failures", () => {
  const result = limitRunFeedback({
    passed: 3,
    failed: 0,
    total: 3,
    results: [{ status: "PASSED" }, { status: "PASSED" }, { status: "PASSED" }],
  });

  assert.equal(result.failed, 0);
  assert.equal(result.results.length, 3);
});
