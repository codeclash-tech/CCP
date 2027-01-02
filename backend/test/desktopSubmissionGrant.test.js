import assert from "node:assert/strict";
import test from "node:test";
import mongoose from "mongoose";
import { createHash } from "node:crypto";
import BattleRoom from "../src/models/BattleRoom.js";
import BattleRoomSubmission from "../src/models/BattleRoomSubmission.js";
import Nonce from "../src/models/Nonce.js";
import {
  prepareDesktopSubmission,
  submitQuestionSolution,
} from "../src/controllers/battleRoomController.js";
import { executionService } from "../src/services/executionService.js";

function responseRecorder() {
  return {
    statusCode: null,
    body: null,
    status(statusCode) {
      this.statusCode = statusCode;
      return this;
    },
    json(body) {
      this.body = body;
      return this;
    },
  };
}

function activeRoom(roomId, questionId) {
  return {
    _id: roomId,
    roomCode: "ABC234",
    isActive: true,
    isDeleted: false,
    startTime: new Date(Date.now() - 60_000),
    endTime: new Date(Date.now() + 60_000),
    questions: [
      {
        _id: questionId,
        visibleTestCases: [{ input: "1", expectedOutput: "1" }],
        hiddenTestCases: [{ input: "999", expectedOutput: "999" }],
      },
    ],
  };
}

function desktopGrantRequest(questionId, codeHash = "c".repeat(64)) {
  return {
    questionId: questionId.toString(),
    codeHash,
    executionId: "0a10b0c0-d0e0-40f0-80a0-0a10b0c0d0e0",
    clientVersion: "1.0.0",
    engineVersion: "1.0.0",
    executionProtocolVersion: 1,
  };
}

test("issues a one-use submission grant without returning test cases", async (t) => {
  const roomId = new mongoose.Types.ObjectId();
  const questionId = new mongoose.Types.ObjectId();
  const userId = new mongoose.Types.ObjectId();
  const submissionId = new mongoose.Types.ObjectId();
  const room = activeRoom(roomId, questionId);
  t.mock.method(BattleRoom, "findOne", () => ({ lean: async () => room }));
  t.mock.method(BattleRoomSubmission, "findOne", () => ({
    lean: async () => ({
      _id: submissionId,
      status: "PENDING",
      questionResults: [{ questionId }],
    }),
  }));
  t.mock.method(Nonce, "findOne", () => ({ lean: async () => null }));
  let nonceArguments;
  const nonceValue = "a".repeat(64);
  t.mock.method(Nonce, "generate", async (...args) => {
    nonceArguments = args;
    return nonceValue;
  });

  const res = responseRecorder();
  await prepareDesktopSubmission(
    {
      params: { roomCode: "ABC234" },
      body: desktopGrantRequest(questionId),
      userId,
    },
    res,
  );

  assert.equal(res.statusCode, 200);
  assert.equal(res.body.nonce, nonceValue);
  assert.equal(res.body.executionId, desktopGrantRequest(questionId).executionId);
  assert.equal(res.body.testCount, 2);
  assert.equal(nonceArguments[0], userId);
  assert.equal(nonceArguments[1], "SUBMIT");
  assert.ok(nonceArguments[2].startsWith(`${roomId}:${submissionId}:${questionId}:${"c".repeat(64)}:`));
  assert.equal(nonceArguments[3], 5 * 60 * 1000);
});

test("reuses an unexpired authorization after a repeated grant request", async (t) => {
  const roomId = new mongoose.Types.ObjectId();
  const questionId = new mongoose.Types.ObjectId();
  const userId = new mongoose.Types.ObjectId();
  const submissionId = new mongoose.Types.ObjectId();
  const nonce = "f".repeat(64);
  t.mock.method(BattleRoom, "findOne", () => ({
    lean: async () => activeRoom(roomId, questionId),
  }));
  t.mock.method(BattleRoomSubmission, "findOne", () => ({
    lean: async () => ({
      _id: submissionId,
      status: "PENDING",
      questionResults: [{ questionId }],
    }),
  }));
  let grantQuery;
  t.mock.method(Nonce, "findOne", (query) => {
    if (query.resourceId) grantQuery = query;
    return {
      lean: async () => ({
        nonce,
        state: "RETRYABLE",
      }),
    };
  });
  t.mock.method(Nonce, "generate", async () => {
    assert.fail("A retry must reuse the existing grant.");
  });

  const res = responseRecorder();
  await prepareDesktopSubmission(
    {
      params: { roomCode: "ABC234" },
      body: desktopGrantRequest(questionId),
      userId,
    },
    res,
  );

  assert.equal(res.statusCode, 200);
  assert.equal(res.body.nonce, nonce);
  assert.equal(grantQuery.userId, userId);
  assert.equal(
    grantQuery.resourceId.startsWith(
      `${roomId}:${submissionId}:${questionId}:${"c".repeat(64)}:`,
    ),
    true,
  );
});

test("reissues a reconciliation grant for a completed result after the room closes", async (t) => {
  const roomId = new mongoose.Types.ObjectId();
  const questionId = new mongoose.Types.ObjectId();
  const userId = new mongoose.Types.ObjectId();
  const submissionId = new mongoose.Types.ObjectId();
  const code = "class Main { }";
  const nonce = "9".repeat(64);
  const room = {
    ...activeRoom(roomId, questionId),
    endTime: new Date(Date.now() - 1_000),
  };
  const codeHash = createHash("sha256").update(code, "utf8").digest("hex");
  t.mock.method(BattleRoom, "findOne", () => ({ lean: async () => room }));
  t.mock.method(BattleRoomSubmission, "findOne", () => ({
    lean: async () => ({
      _id: submissionId,
      status: "COMPLETED",
      questionResults: [
        { questionId, status: "ACCEPTED", code },
      ],
    }),
  }));
  let grantQuery;
  t.mock.method(Nonce, "findOne", (query) => {
    if (query.resourceId) grantQuery = query;
    return { lean: async () => ({ nonce, state: "COMPLETED" }) };
  });
  t.mock.method(Nonce, "generate", async () => {
    assert.fail("A persisted result should reuse its reconciliation grant.");
  });

  const res = responseRecorder();
  await prepareDesktopSubmission(
    {
      params: { roomCode: "ABC234" },
      body: desktopGrantRequest(questionId, codeHash),
      userId,
    },
    res,
  );

  assert.equal(res.statusCode, 200);
  assert.equal(res.body.nonce, nonce);
  assert.equal(res.body.executionId, desktopGrantRequest(questionId).executionId);
  assert.equal(res.body.testCount, 2);
  assert.equal(
    grantQuery.resourceId.startsWith(
      `${roomId}:${submissionId}:${questionId}:${codeHash}:`,
    ),
    true,
  );
});

test("does not authorize new code for a completed submission after the room closes", async (t) => {
  const roomId = new mongoose.Types.ObjectId();
  const questionId = new mongoose.Types.ObjectId();
  const userId = new mongoose.Types.ObjectId();
  const room = {
    ...activeRoom(roomId, questionId),
    endTime: new Date(Date.now() - 1_000),
  };
  t.mock.method(BattleRoom, "findOne", () => ({ lean: async () => room }));
  t.mock.method(BattleRoomSubmission, "findOne", () => ({
    lean: async () => ({
      status: "COMPLETED",
      questionResults: [
        { questionId, status: "ACCEPTED", code: "class Main {}" },
      ],
    }),
  }));
  let nonceIssued = false;
  t.mock.method(Nonce, "findOne", () => {
    nonceIssued = true;
    return { lean: async () => null };
  });
  t.mock.method(Nonce, "generate", async () => {
    assert.fail("A completed room must not authorize new source.");
  });

  const res = responseRecorder();
  await prepareDesktopSubmission(
    {
      params: { roomCode: "ABC234" },
      body: desktopGrantRequest(
        questionId,
        createHash("sha256")
          .update("class Main { int changed; }", "utf8")
          .digest("hex"),
      ),
      userId,
    },
    res,
  );

  assert.equal(res.statusCode, 409);
  assert.equal(nonceIssued, false);
});

test("does not issue execution grants to a user without a room submission", async (t) => {
  const roomId = new mongoose.Types.ObjectId();
  const questionId = new mongoose.Types.ObjectId();
  t.mock.method(BattleRoom, "findOne", () => ({
    lean: async () => activeRoom(roomId, questionId),
  }));
  t.mock.method(BattleRoomSubmission, "findOne", () => ({
    lean: async () => null,
  }));
  let nonceGenerated = false;
  t.mock.method(Nonce, "generate", async () => {
    nonceGenerated = true;
    return "unused";
  });

  const res = responseRecorder();
  await prepareDesktopSubmission(
    {
      params: { roomCode: "ABC234" },
      body: desktopGrantRequest(questionId),
      userId: new mongoose.Types.ObjectId(),
    },
    res,
  );

  assert.equal(res.statusCode, 403);
  assert.equal(nonceGenerated, false);
  assert.equal(res.body.error, "You have not joined this battle.");
});
