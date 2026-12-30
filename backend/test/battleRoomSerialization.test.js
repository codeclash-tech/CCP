import assert from "node:assert/strict";
import test from "node:test";
import BattleRoom from "../src/models/BattleRoom.js";

test("public room serialization hides hidden test cases but omits protected authoring data", () => {
  const room = new BattleRoom({
    roomCode: "PUBLIC1",
    title: "Serialization test",
    questions: [
      {
        title: "Sum",
        description: "Add two values.",
        signature: {
          name: "sum",
          returnType: "int",
          params: [{ name: "values", type: "int[]" }],
        },
        visibleTestCases: [{ input: "1\n2", expectedOutput: "3" }],
        hiddenTestCases: [{ input: "999\n1", expectedOutput: "1000" }],
        referenceSolution: "public class Solution {}",
      },
    ],
  });

  const publicQuestion = JSON.parse(JSON.stringify(room.toPublicJSON())).questions[0];
  // Only visible cases are exposed to participants.
  assert.equal(publicQuestion.testCases.length, 1);
  assert.deepEqual(publicQuestion.testCases[0], {
    input: "1\n2",
    expectedOutput: "3",
    description: "",
    parameterValues: null,
  });
  assert.equal(publicQuestion.hiddenTestCaseCount, 1);
  assert.equal(JSON.stringify(publicQuestion).includes("999"), false);
  assert.equal("visibleTestCases" in publicQuestion, false);
  assert.equal("hiddenTestCases" in publicQuestion, false);
  assert.equal("referenceSolution" in publicQuestion, false);
});

test("creator serialization retains unified test cases and reference solution", () => {
  const room = new BattleRoom({
    roomCode: "OWNER01",
    title: "Creator serialization test",
    questions: [
      {
        title: "Sum",
        description: "Add two values.",
        visibleTestCases: [],
        hiddenTestCases: [{ input: "999\n1", expectedOutput: "1000" }],
        referenceSolution: "public class Solution {}",
      },
    ],
  });

  const creatorQuestion = room.toCreatorJSON().questions[0];
  assert.equal(creatorQuestion.testCases.length, 1);
  assert.equal("visibleTestCases" in creatorQuestion, false);
  assert.equal("hiddenTestCases" in creatorQuestion, false);
  assert.equal(creatorQuestion.referenceSolution, "public class Solution {}");
});

test("creator serialization marks hidden test cases so authors can review them", () => {
  const room = new BattleRoom({
    roomCode: "HIDDEN1",
    title: "Hidden case serialization",
    questions: [
      {
        title: "Sum",
        description: "Add two values.",
        testCases: [
          { input: "1\n2", expectedOutput: "3", isHidden: false },
          { input: "999\n1", expectedOutput: "1000", isHidden: true },
        ],
      },
    ],
  });

  const creatorQuestion = room.toCreatorJSON().questions[0];
  assert.equal(creatorQuestion.testCases.length, 2);
  assert.equal(creatorQuestion.testCases[0].isHidden, false);
  assert.equal(creatorQuestion.testCases[1].isHidden, true);
});
