import assert from "node:assert/strict";
import test from "node:test";
import mongoose from "mongoose";
import Challenge from "../src/models/Challenge.js";
import { normalizeChallengePayload } from "../src/services/challengeAuthoringService.js";
import { normalizeTestCases as normalizeRoomTestCases } from "../src/services/battleRoomAuthoringService.js";

test("participant challenge data hides hidden test cases and omits reference solutions", () => {
  const challenge = new Challenge({
    title: "Reference output protection",
    slug: "reference-output-protection",
    description: "A serialization regression test.",
    createdBy: new mongoose.Types.ObjectId(),
    signature: { name: "answer", returnType: "int", params: [] },
    referenceSolutions: {
      java: "public class Solution { public int answer() { return 42; } }",
    },
    visibleTestCases: [
      { input: "", expectedOutput: "42", isHidden: false },
      { input: "secret", expectedOutput: "private", isHidden: true },
    ],
    hiddenTestCases: [
      { input: "secret", expectedOutput: "private", isHidden: true },
    ],
  });

  const participantData = challenge.toUserJSON();
  const participantJson = JSON.stringify(participantData);
  assert.equal("referenceSolutions" in participantData, false);
  assert.equal(participantJson.includes("public class Solution"), false);
  // Hidden test case input/output must never reach participants.
  assert.equal(participantJson.includes("secret"), false);
  assert.equal(participantJson.includes("private"), false);
  assert.equal(participantData.hiddenTestCaseCount, 1);
  assert.equal("visibleTestCases" in participantData, false);
  assert.equal("hiddenTestCases" in participantData, false);
  assert.deepEqual(
    participantData.testCases.map((testCase) => testCase.expectedOutput),
    ["42"],
  );
});

test("admin challenge serialization returns a unified test case collection", () => {
  const challenge = new Challenge({
    title: "Admin authoring data",
    slug: "admin-authoring-data",
    description: "An authoring serialization regression test.",
    createdBy: new mongoose.Types.ObjectId(),
    referenceSolutions: { java: "class Solution {}" },
    visibleTestCases: [{ input: "1", expectedOutput: "1" }],
    hiddenTestCases: [{ input: "2", expectedOutput: "2", isHidden: true }],
  });

  const adminData = challenge.toAdminJSON();
  assert.deepEqual(adminData.referenceSolutions, { java: "class Solution {}" });
  assert.deepEqual(adminData.testCases.map((testCase) => testCase.expectedOutput), ["1", "2"]);
  assert.equal(adminData.testCases[1].isHidden, true);
  assert.equal("visibleTestCases" in adminData, false);
  assert.equal("hiddenTestCases" in adminData, false);
});

test("normalizeChallengePayload preserves hidden flags and parameter values", () => {
  const normalized = normalizeChallengePayload({
    title: "Hidden authoring",
    description: "Authoring keeps hidden test cases.",
    constraints: "",
    functionSignatures: { java: "public int add(int a, int b)" },
    referenceSolutions: { java: "class Solution { int add(int a, int b) { return a + b; } }" },
    testCases: [
      { input: "1,2", expectedOutput: "3", parameterValues: { a: "1", b: "2" } },
      { input: "5,7", expectedOutput: "12", isHidden: true, parameterValues: { a: "5", b: "7" } },
    ],
  });

  assert.equal(normalized.testCases.length, 2);
  assert.equal(normalized.testCases[0].isHidden, undefined);
  assert.equal(normalized.testCases[1].isHidden, true);
  assert.deepEqual(normalized.testCases[1].parameterValues, { a: "5", b: "7" });
});

test("battle room authoring normalization preserves hidden flags", () => {
  const signature = { name: "add", returnType: "int", params: [{ name: "a", type: "int" }, { name: "b", type: "int" }] };
  const cases = normalizeRoomTestCases(
    [
      { input: "1,2", expectedOutput: "3", parameterValues: { a: "1", b: "2" } },
      { input: "5,7", expectedOutput: "12", isHidden: true, parameterValues: { a: "5", b: "7" } },
    ],
    signature,
  );

  assert.equal(cases.length, 2);
  assert.equal(cases[0].isHidden, undefined);
  assert.equal(cases[1].isHidden, true);
  assert.deepEqual(cases[1].parameterValues, { a: "5", b: "7" });
});
