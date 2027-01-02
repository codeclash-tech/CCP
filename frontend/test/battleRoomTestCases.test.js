import assert from "node:assert/strict";
import test from "node:test";
import {
  createParameterTestCasesJsonSample,
  parseParameterTestCasesJson,
} from "../src/utils/battleRoomTestCases.js";

const params = [
  { name: "nums", type: "int[]" },
  { name: "target", type: "int" },
  { name: "label", type: "string" },
];

test("imports parameter arrays into the authoring format and leaves outputs for generation", () => {
  const imported = parseParameterTestCasesJson(
    JSON.stringify([
      {
        parameterValues: { nums: [2, 7], target: 9, label: "pair" },
        isHidden: true,
      },
    ]),
    params,
  );

  assert.deepEqual(imported, [
    {
      parameterValues: { nums: "[2,7]", target: "9", label: "pair" },
      expectedOutput: "",
      description: "",
      isHidden: true,
    },
  ]);
});

test("rejects malformed or incomplete JSON cases and enforces the room limit", () => {
  assert.throws(() => parseParameterTestCasesJson("{", params), /valid JSON/);
  assert.throws(
    () =>
      parseParameterTestCasesJson(
        JSON.stringify([{ parameterValues: { nums: [1], target: 2 } }]),
        params,
      ),
    /missing a value for "label"/,
  );
  assert.throws(
    () =>
      parseParameterTestCasesJson(
        JSON.stringify([{ parameterValues: { nums: [1], target: 2, label: "x" } }]),
        params,
        50,
      ),
    /at most 50/,
  );
});

test("sample JSON uses the current signature parameter names and types", () => {
  const sample = JSON.parse(createParameterTestCasesJsonSample(params));
  assert.deepEqual(sample[0].parameterValues, {
    nums: [1, 2, 3],
    target: 1,
    label: "example",
  });
});
