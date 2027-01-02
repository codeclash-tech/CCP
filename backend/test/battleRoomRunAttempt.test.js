import assert from "node:assert/strict";
import test from "node:test";
import BattleRoom from "../src/models/BattleRoom.js";
import BattleRoomSubmission from "../src/models/BattleRoomSubmission.js";
import {
  recordQuestionRunAttempt,
  runQuestionSolution,
} from "../src/controllers/battleRoomController.js";
import { executionService } from "../src/services/executionService.js";

const roomCode = "ABC123";
const questionId = "0123456789abcdef01234567";

function responseRecorder() {
  return {
    statusCode: 200,
    body: null,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(body) {
      this.body = body;
      return this;
    },
  };
}

function activeRoom() {
  return {
    _id: "room-id",
    roomCode,
    createdBy: "creator-id",
    status: "ACTIVE",
    isDeleted: false,
    startTime: new Date(Date.now() - 60_000),
    endTime: new Date(Date.now() + 60_000),
    questions: [
      {
        _id: questionId,
        testCases: [{ input: "1", expectedOutput: "1", isHidden: false }],
      },
    ],
  };
}

test("creator Run clicks are counted for server-executed code", async () => {
  const originalFindOne = BattleRoom.findOne;
  const originalUpdateOne = BattleRoomSubmission.updateOne;
  const originalExecute = executionService.execute;
  const updates = [];
  BattleRoom.findOne = () => ({ lean: async () => activeRoom() });
  BattleRoomSubmission.updateOne = async (filter, update) => {
    updates.push({ filter, update });
    return { matchedCount: 1 };
  };
  executionService.execute = async () => ({
    status: "COMPLETED",
    passed: 1,
    failed: 0,
    total: 1,
    results: [{ input: "1", expectedOutput: "1", output: "1", status: "PASSED" }],
  });

  try {
    const res = responseRecorder();
    await runQuestionSolution(
      {
        params: { roomCode },
        body: { questionId, code: "class Main {}", language: "java" },
        userId: "creator-id",
      },
      res,
    );

    assert.equal(res.statusCode, 200);
    assert.equal(updates.length, 1);
    assert.deepEqual(updates[0].update, {
      $inc: { "questionResults.$.runAttempts": 1 },
    });
  } finally {
    BattleRoom.findOne = originalFindOne;
    BattleRoomSubmission.updateOne = originalUpdateOne;
    executionService.execute = originalExecute;
  }
});

test("creator Run clicks are counted for desktop-local code", async () => {
  const originalFindOne = BattleRoom.findOne;
  const originalUpdateOne = BattleRoomSubmission.updateOne;
  const updates = [];
  BattleRoom.findOne = () => ({ select: async () => activeRoom() });
  BattleRoomSubmission.updateOne = async (filter, update) => {
    updates.push({ filter, update });
    return { matchedCount: 1 };
  };

  try {
    const res = responseRecorder();
    await recordQuestionRunAttempt(
      {
        params: { roomCode },
        body: { questionId },
        userId: "creator-id",
      },
      res,
    );

    assert.equal(res.statusCode, 200);
    assert.equal(res.body.counted, true);
    assert.equal(updates.length, 1);
    assert.deepEqual(updates[0].update, {
      $inc: { "questionResults.$.runAttempts": 1 },
    });
  } finally {
    BattleRoom.findOne = originalFindOne;
    BattleRoomSubmission.updateOne = originalUpdateOne;
  }
});
