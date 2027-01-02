import assert from "node:assert/strict";
import test from "node:test";
import mongoose from "mongoose";
import { createHash } from "node:crypto";
import BattleRoom from "../src/models/BattleRoom.js";
import BattleRoomSubmission from "../src/models/BattleRoomSubmission.js";
import AssessmentIntegritySession from "../src/models/AssessmentIntegritySession.js";
import { submitLocalQuestionResult } from "../src/controllers/battleRoomController.js";
import { executionService } from "../src/services/executionService.js";
import {
  computeSourceHash,
  createLocalResultEnvelope,
} from "../src/services/localResultEnvelope.js";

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

process.env.LOCAL_RESULT_SIGNING_SECRET =
  process.env.LOCAL_RESULT_SIGNING_SECRET ||
  "local-submit-test-signing-secret-0123456789";

function silenceIntegritySessions(t) {
  t.mock.method(AssessmentIntegritySession, "updateMany", async () => ({
    modifiedCount: 0,
  }));
}

function activeRoom(roomId, questionId) {
  return {
    _id: roomId,
    roomCode: "ABC234",
    createdBy: new mongoose.Types.ObjectId(),
    isActive: true,
    isDeleted: false,
    startTime: new Date(Date.now() - 60_000),
    endTime: new Date(Date.now() + 60_000),
    questions: [
      {
        _id: questionId,
        title: "Echo",
        points: 100,
        visibleTestCases: [
          { input: "1", expectedOutput: "1" },
          { input: "2", expectedOutput: "2" },
        ],
        hiddenTestCases: [{ input: "999", expectedOutput: "999" }],
      },
    ],
  };
}

function localRequest({ roomId, questionId, code, results }) {
  const userId = new mongoose.Types.ObjectId();
  const envelopeData = createLocalResultEnvelope({
    userId,
    kind: "BATTLE_ROOM",
    questionId: String(questionId),
    code,
    result: { results },
  });
  return {
    userId,
    body: {
      questionId: String(questionId),
      code,
      language: "java",
      ...envelopeData,
    },
  };
}

test("scores a local result without running the server engine", async (t) => {
  silenceIntegritySessions(t);
  const roomId = new mongoose.Types.ObjectId();
  const questionId = new mongoose.Types.ObjectId();
  const submissionId = new mongoose.Types.ObjectId();
  const code = "public class Main {}";
  const room = activeRoom(roomId, questionId);
  const submission = {
    _id: submissionId,
    status: "PENDING",
    startTime: new Date(Date.now() - 30_000),
    questionResults: [
      {
        questionId,
        status: "PENDING",
        revision: 0,
        score: 0,
        passed: 0,
        failed: 0,
      },
    ],
  };
  let executionCalled = false;
  t.mock.method(executionService, "execute", async () => {
    executionCalled = true;
    throw new Error("Server-side execution must not run.");
  });
  t.mock.method(BattleRoom, "findOne", () => ({
    select() {
      return this;
    },
    lean: async () => room,
  }));
  t.mock.method(BattleRoomSubmission, "findOne", async () => submission);
  t.mock.method(BattleRoomSubmission, "updateOne", async () => ({
    matchedCount: 1,
  }));
  t.mock.method(BattleRoomSubmission, "findById", () => ({
    select() {
      return this;
    },
    lean: async () => ({ ...submission, status: "COMPLETED" }),
  }));

  const { userId, body } = localRequest({
    roomId,
    questionId,
    code,
    results: [
      { status: "PASSED", executionTime: 10, memoryUsed: 20 },
      { status: "PASSED", executionTime: 10, memoryUsed: 20 },
    ],
  });
  const res = responseRecorder();
  await submitLocalQuestionResult(
    { params: { roomCode: "ABC234" }, body, userId },
    res,
  );

  assert.equal(res.statusCode, 201, JSON.stringify(res.body));
  assert.equal(res.body.questionResult.verificationStatus, "VERIFIED");
  assert.equal(res.body.questionResult.verificationStatus, "VERIFIED");
  assert.equal(res.body.questionResult.score, 100);
  assert.equal(res.body.questionResult.passed, 2);
  assert.equal(res.body.questionResult.failed, 0);
  assert.equal(res.body.questionResult.total, 2);
  assert.equal(executionCalled, false);
});

test("computes partial score from passed test count", async (t) => {
  silenceIntegritySessions(t);
  const roomId = new mongoose.Types.ObjectId();
  const questionId = new mongoose.Types.ObjectId();
  const submissionId = new mongoose.Types.ObjectId();
  const code = "public class Main {}";
  const room = activeRoom(roomId, questionId);
  const submission = {
    _id: submissionId,
    status: "PENDING",
    startTime: new Date(Date.now() - 30_000),
    questionResults: [
      {
        questionId,
        status: "PENDING",
        revision: 0,
        score: 0,
        passed: 0,
        failed: 0,
      },
    ],
  };
  t.mock.method(BattleRoom, "findOne", () => ({
    select() {
      return this;
    },
    lean: async () => room,
  }));
  t.mock.method(BattleRoomSubmission, "findOne", async () => submission);
  t.mock.method(BattleRoomSubmission, "updateOne", async () => ({
    matchedCount: 1,
  }));
  t.mock.method(BattleRoomSubmission, "findById", () => ({
    select() {
      return this;
    },
    lean: async () => ({ ...submission, status: "PROCESSING" }),
  }));

  const { userId, body } = localRequest({
    roomId,
    questionId,
    code,
    results: [
      { status: "PASSED", executionTime: 10, memoryUsed: 20 },
      { status: "WRONG_ANSWER", executionTime: 10, memoryUsed: 20 },
    ],
  });
  const res = responseRecorder();
  await submitLocalQuestionResult(
    { params: { roomCode: "ABC234" }, body, userId },
    res,
  );

  assert.equal(res.statusCode, 201);
  assert.equal(res.body.questionResult.status, "WRONG_ANSWER");
  assert.equal(res.body.questionResult.score, 50);
  assert.equal(res.body.questionResult.passed, 1);
  assert.equal(res.body.questionResult.failed, 1);
});

test("rejects a repeat submission for an already verified question", async (t) => {
  const roomId = new mongoose.Types.ObjectId();
  const questionId = new mongoose.Types.ObjectId();
  const submissionId = new mongoose.Types.ObjectId();
  const code = "public class Main {}";
  const room = activeRoom(roomId, questionId);
  const submission = {
    _id: submissionId,
    status: "PROCESSING",
    startTime: new Date(Date.now() - 30_000),
    questionResults: [
      {
        questionId,
        code,
        sourceHash: computeSourceHash(code),
        status: "WRONG_ANSWER",
        verificationStatus: "VERIFIED",
        revision: 1,
        score: 33.33,
        passed: 1,
        failed: 2,
        total: 3,
      },
    ],
  };
  let updateCalled = false;
  t.mock.method(BattleRoom, "findOne", () => ({
    select() {
      return this;
    },
    lean: async () => room,
  }));
  t.mock.method(BattleRoomSubmission, "findOne", async () => submission);
  t.mock.method(BattleRoomSubmission, "updateOne", async () => {
    updateCalled = true;
    return { matchedCount: 1 };
  });

  const { userId, body } = localRequest({
    roomId,
    questionId,
    code,
    results: [
      { status: "PASSED" },
      { status: "WRONG_ANSWER" },
      { status: "WRONG_ANSWER" },
    ],
  });
  const res = responseRecorder();
  await submitLocalQuestionResult(
    { params: { roomCode: "ABC234" }, body, userId },
    res,
  );

  assert.equal(res.statusCode, 409);
  assert.equal(res.body.code, "QUESTION_ALREADY_SUBMITTED");
  assert.equal(updateCalled, false);
});

test("rejects a forged or tampered envelope without touching the DB", async (t) => {
  const roomId = new mongoose.Types.ObjectId();
  const questionId = new mongoose.Types.ObjectId();
  const code = "public class Main {}";
  const room = activeRoom(roomId, questionId);
  let updated = false;
  t.mock.method(BattleRoom, "findOne", () => ({
    select() {
      return this;
    },
    lean: async () => room,
  }));
  t.mock.method(BattleRoomSubmission, "findOne", async () => ({
    _id: new mongoose.Types.ObjectId(),
    status: "PENDING",
    startTime: new Date(Date.now() - 30_000),
    questionResults: [{ questionId, status: "PENDING", revision: 0 }],
  }));
  t.mock.method(BattleRoomSubmission, "updateOne", async () => {
    updated = true;
    return { matchedCount: 1 };
  });

  const { userId, body } = localRequest({
    roomId,
    questionId,
    code,
    results: [
      { status: "PASSED", executionTime: 10, memoryUsed: 20 },
      { status: "PASSED", executionTime: 10, memoryUsed: 20 },
    ],
  });
  const res = responseRecorder();
  await submitLocalQuestionResult(
    {
      params: { roomCode: "ABC234" },
      body: { ...body, mac: "0".repeat(64) },
      userId,
    },
    res,
  );

  assert.equal(res.statusCode, 400);
  assert.match(res.body.error, /signature is invalid/i);
  assert.equal(updated, false);
});

test("rejects a payload signed for another user", async (t) => {
  const roomId = new mongoose.Types.ObjectId();
  const questionId = new mongoose.Types.ObjectId();
  const code = "public class Main {}";
  const room = activeRoom(roomId, questionId);
  t.mock.method(BattleRoom, "findOne", () => ({
    select() {
      return this;
    },
    lean: async () => room,
  }));
  t.mock.method(BattleRoomSubmission, "findOne", async () => ({
    _id: new mongoose.Types.ObjectId(),
    status: "PENDING",
    startTime: new Date(Date.now() - 30_000),
    questionResults: [{ questionId, status: "PENDING", revision: 0 }],
  }));

  const { body } = localRequest({
    roomId,
    questionId,
    code,
    results: [
      { status: "PASSED", executionTime: 10, memoryUsed: 20 },
      { status: "PASSED", executionTime: 10, memoryUsed: 20 },
    ],
  });
  const res = responseRecorder();
  await submitLocalQuestionResult(
    {
      params: { roomCode: "ABC234" },
      body,
      userId: new mongoose.Types.ObjectId(),
    },
    res,
  );

  assert.equal(res.statusCode, 400);
});

test("rejects results whose count does not match the configured visible test cases", async (t) => {
  const roomId = new mongoose.Types.ObjectId();
  const questionId = new mongoose.Types.ObjectId();
  const code = "public class Main {}";
  const room = activeRoom(roomId, questionId);
  t.mock.method(BattleRoom, "findOne", () => ({
    select() {
      return this;
    },
    lean: async () => room,
  }));
  t.mock.method(BattleRoomSubmission, "findOne", async () => ({
    _id: new mongoose.Types.ObjectId(),
    status: "PENDING",
    startTime: new Date(Date.now() - 30_000),
    questionResults: [{ questionId, status: "PENDING", revision: 0 }],
  }));

  const { userId, body } = localRequest({
    roomId,
    questionId,
    code,
    results: [{ status: "PASSED", executionTime: 10, memoryUsed: 20 }],
  });
  const res = responseRecorder();
  await submitLocalQuestionResult(
    { params: { roomCode: "ABC234" }, body, userId },
    res,
  );

  assert.equal(res.statusCode, 400);
  assert.match(res.body.error, /does not match the configured test cases/i);
});

test("legacy server-verify submit endpoint is disabled", async () => {
  const { submitQuestionSolution } =
    await import("../src/controllers/battleRoomController.js");
  const res = responseRecorder();
  await submitQuestionSolution(
    {
      params: { roomCode: "ABC234" },
      body: {},
      userId: new mongoose.Types.ObjectId(),
    },
    res,
  );
  assert.equal(res.statusCode, 410);
  assert.equal(res.body.code, "SERVER_EXECUTION_DISABLED");
});

test("source hash helper is stable", () => {
  assert.equal(
    computeSourceHash("class Main {}"),
    createHash("sha256").update("class Main {}", "utf8").digest("hex"),
  );
});
