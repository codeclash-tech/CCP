import BattleRoom from "../models/BattleRoom.js";
import BattleRoomSubmission from "../models/BattleRoomSubmission.js";
import AssessmentIntegritySession from "../models/AssessmentIntegritySession.js";
import Nonce from "../models/Nonce.js";
import { createHash } from "node:crypto";
import { executionService } from "../services/executionService.js";
import {
  closeBattleRoomAndNotify,
  retryBattleRoomResultDelivery,
} from "../services/battleRoomClosureService.js";
import { composeProgram } from "../services/wrapperGenerator.js";
import {
  getStoredSignature,
  validateSignature,
} from "../services/signatureParser.js";
import { convertParameterValuesToInput } from "../services/parameterConverter.js";
import { composeStarterFile } from "../services/languageTemplates.js";
import {
  getRoomReportData,
  streamCompleteRoomPDF,
  streamRoomResultsExcel,
  streamParticipantReportPDF,
} from "../services/reportService.js";
import {
  getRoomWindowState,
  isCodeExecutionAllowed,
  buildBlockedRoomPayload,
  hasScheduledWindow,
  ROOM_WINDOW_STATE,
} from "../services/scheduleGuard.js";
import {
  countRoomTestCases,
  calculateQuestionScore,
  isBattleRoomRankedEligible,
} from "../services/battleRoomScoring.js";
import {
  LOCAL_EXECUTION_PROTOCOL_VERSION,
  validateLocalExecutionTranscript,
} from "../services/localExecutionProtocol.js";
import {
  RANKED_SUBMISSION_STATUSES,
  getRoomExecutionTime,
  getRoomMemoryUsed,
  getRoomRank,
  getRoomSubmissionTime,
  sortRoomSubmissions,
} from "../services/battleRoomRanking.js";
import { getOrganizationProfileName } from "../utils/organizationProfile.js";
import { calculateIntegrityRisk } from "../services/assessmentIntegrityService.js";
import {
  normalizeAllowedEmails,
} from "../utils/battleRoomAccess.js";
import {
  sanitizeParticipantExecutionError,
  sanitizeParticipantTestResult,
} from "../services/participantExecutionSerialization.js";
import {
  finalizeBattleRoomSubmission,
  wakeBattleRoomVerificationWorker,
} from "../services/battleRoomVerificationService.js";
import { getBattleRoomLeaderboard } from "../services/battleRoomLeaderboardService.js";
import {
  LocalResultEnvelopeError,
  computeSourceHash,
  normalizeLocalResult,
  openLocalResultEnvelope,
} from "../services/localResultEnvelope.js";

const ONE_YEAR_MS = 365 * 24 * 60 * 60 * 1000;

const DESKTOP_CLIENT_VERSION = process.env.COGNICLASH_DESKTOP_VERSION || "1.0.0";
const DESKTOP_ENGINE_VERSION = process.env.COGNICLASH_ENGINE_VERSION || "1.0.0";

function getLeaderboardOrganization(submission) {
  const currentOrganization = submission.userId?.organization;
  if (typeof currentOrganization === "string") {
    const normalized = currentOrganization.trim();
    return normalized && normalized !== "Unspecified" ? normalized : "—";
  }
  return String(submission.participantOrganization || "").trim() || "—";
}

function hashVersion(value) {
  return createHash("sha256").update(JSON.stringify(value), "utf8").digest("hex");
}

const BATTLE_ROOM_DIFFICULTIES = ["EASY", "MEDIUM", "HARD"];
const BATTLE_ROOM_PROBLEM_TYPES = [
  "array", "string", "linked-list", "tree", "graph", "matrix",
  "dynamic-programming", "greedy", "stack", "queue", "binary-search",
  "math", "bit-manipulation", "custom",
];

/**
 * Coerce authoring-form values into the values the BattleRoom schema accepts,
 * so a stray case difference or unknown option never fails room.save().
 */
function normalizeQuestionDifficulty(value) {
  const upper = String(value || "").trim().toUpperCase();
  return BATTLE_ROOM_DIFFICULTIES.includes(upper) ? upper : "MEDIUM";
}

function normalizeQuestionProblemType(value) {
  const lower = String(value || "").trim().toLowerCase();
  return BATTLE_ROOM_PROBLEM_TYPES.includes(lower) ? lower : "array";
}

const SCHEDULE_DURATION_UNITS = [
  { unit: "weeks", minutes: 10080 },
  { unit: "days", minutes: 1440 },
  { unit: "hours", minutes: 60 },
  { unit: "minutes", minutes: 1 },
];
const MAX_TIME_LIMIT = 2000;

/**
 * Express a duration in minutes as a schema-valid { value, unit } pair
 * (timeLimit 1..2000, unit weeks/days/hours/minutes).
 *
 * Prefers a unit that divides the duration evenly, then falls back to the
 * smallest unit that still fits the 2000 cap (rounded up, so the battle window
 * is never shortened). Windows longer than 2000 minutes that do not divide
 * evenly into days/hours previously fell through to "raw minutes" and broke
 * room.save() with a max-value validation error.
 */
function toTimeLimit(durationMinutes) {
  const exact = SCHEDULE_DURATION_UNITS.find(
    ({ minutes }) =>
      durationMinutes % minutes === 0 && durationMinutes / minutes <= MAX_TIME_LIMIT,
  );
  if (exact) {
    return { value: durationMinutes / exact.minutes, unit: exact.unit };
  }
  // Fall back to the smallest unit that still fits, for the closest match
  // (e.g. 4019 min -> 67 hours = 4020 min, not 1 week).
  const fitting = [...SCHEDULE_DURATION_UNITS]
    .reverse()
    .find(({ minutes }) => durationMinutes / minutes <= MAX_TIME_LIMIT);
  if (fitting) {
    return {
      value: Math.ceil(durationMinutes / fitting.minutes),
      unit: fitting.unit,
    };
  }
  return { value: MAX_TIME_LIMIT, unit: "weeks" };
}

/**
 * Resolve the canonical judge input for a test case. The parameter-based
 * authoring wizard fills `parameterValues` and leaves `input` empty until the
 * reference solution is run, so fall back to converting those values using the
 * question signature when `input` was not provided.
 */
function resolveTestCaseInput(testCase, signature) {
  if (
    testCase &&
    typeof testCase.input === "string" &&
    testCase.input.trim() !== ""
  ) {
    return testCase.input;
  }
  const parameterValues = testCase?.parameterValues;
  if (
    parameterValues &&
    typeof parameterValues === "object" &&
    signature &&
    signature.name
  ) {
    const storedSignature = getStoredSignature(signature);
    const converted = convertParameterValuesToInput(
      storedSignature,
      parameterValues,
    );
    if (converted.trim() !== "") return converted;
  }
  return typeof testCase?.input === "string" ? testCase.input : "";
}

const DEFAULT_PROCTORING_SETTINGS = Object.freeze({
  fullscreen: true,
  tabSwitch: true,
  windowBlur: true,
  copyPaste: true,
  devTools: true,
});

function normalizeProctoringSettings(settings) {
  if (settings === undefined) return { ...DEFAULT_PROCTORING_SETTINGS };
  if (!settings || typeof settings !== "object" || Array.isArray(settings)) {
    throw new TypeError("Proctoring settings must be an object of boolean values.");
  }
  const normalized = {};
  for (const key of Object.keys(DEFAULT_PROCTORING_SETTINGS)) {
    if (settings[key] !== undefined && typeof settings[key] !== "boolean") {
      throw new TypeError(`The proctoring setting "${key}" must be true or false.`);
    }
    normalized[key] = settings[key] ?? DEFAULT_PROCTORING_SETTINGS[key];
  }
  if (Object.keys(settings).some((key) => !Object.hasOwn(DEFAULT_PROCTORING_SETTINGS, key))) {
    throw new TypeError("The proctoring settings include an unsupported method.");
  }
  return normalized;
}

function getRoomQuestionTestCases(question) {
  const canonical = Array.isArray(question?.testCases) ? question.testCases : [];
  const cases = canonical.length
    ? [...canonical, ...(question.hiddenTestCases || [])]
    : [
        ...(question.visibleTestCases || []),
        ...(question.hiddenTestCases || []),
      ];
  const seen = new Set();
  return cases.filter((testCase) => {
    const key = `${testCase?.input ?? ""}\u0000${testCase?.expectedOutput ?? ""}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function getQuestionExecutionVersions(question) {
  const testCases = getRoomQuestionTestCases(question).map((testCase) => ({
    input: testCase.input,
    expectedOutput: testCase.expectedOutput ?? "",
  }));
  return {
    challengeVersion: hashVersion({
      title: question.title,
      description: question.description,
      signature: question.signature || null,
      points: Number(question.points) || 0,
      testCases,
    }),
    testSetVersion: hashVersion(testCases),
    testCases,
  };
}

/**
 * Participant-visible test cases. Local execution runs these cases only (the
 * client never receives hidden cases), so a local-submit result is scored
 * against exactly this set.
 */
function getLocalQuestionTestCases(question) {
  const canonical = Array.isArray(question?.testCases) ? question.testCases : [];
  const explicitHidden = new Set(
    [
      ...(Array.isArray(question?.hiddenTestCases) ? question.hiddenTestCases : []),
      ...canonical.filter((testCase) => testCase?.isHidden),
    ].map((testCase) => `${testCase?.input ?? ""}\u0000${testCase?.expectedOutput ?? ""}`),
  );
  return getRoomQuestionTestCases(question)
    .filter((testCase) => {
      if (testCase?.isHidden) return false;
      const key = `${testCase?.input ?? ""}\u0000${testCase?.expectedOutput ?? ""}`;
      return !explicitHidden.has(key);
    })
    .map((testCase) => ({
      input: testCase.input,
      expectedOutput: testCase.expectedOutput ?? "",
    }));
}

function logBattleRoomSubmissionEvent(event, details) {
  if (process.env.BATTLE_ROOM_PERF_LOGS !== "true") return;
  console.info(
    "[ExecutionPerf] " +
      JSON.stringify({ event, timestamp: new Date().toISOString(), ...details }),
  );
}

function warmUpJudgeEngine() {
  // Server-side execution is disabled (local-only), so there is nothing to warm up.
  return;
}

function generateRoomCode() {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let code = "";
  for (let i = 0; i < 6; i++) {
    code += chars.charAt(Math.floor(Math.random() * chars.length));
  }
  return code;
}

function isValidLanguage(lang) {
  return String(lang || "").toLowerCase() === "java";
}

function buildParticipantSubmissionResponse(
  questionResult,
  currentSubmission,
  testCaseCount,
) {
  const officialSubmissionFinal =
    currentSubmission.status === "COMPLETED" ||
    currentSubmission.status === "DISQUALIFIED";
  const verified =
    questionResult.verificationStatus === "VERIFIED" ||
    (!questionResult.verificationStatus &&
      !["PENDING", "PROCESSING", "ERROR"].includes(questionResult.status));
  const results = verified
    ? (questionResult.results || []).map((result) =>
        sanitizeParticipantTestResult(result),
      )
    : [];
  const passed = Math.min(testCaseCount, questionResult.passed || 0);
  const failed = testCaseCount - passed;
  return {
    message: verified ? "Solution verified." : "Submission received.",
    submissionId: currentSubmission._id,
    questionResult: {
      questionId: questionResult.questionId,
      questionTitle: questionResult.questionTitle,
      language: questionResult.language,
      status: questionResult.status,
      verificationStatus:
        questionResult.verificationStatus || (verified ? "VERIFIED" : null),
      executionMode: questionResult.executionMode || "SERVER_VERIFIED",
      verificationSubmittedAt: questionResult.verificationSubmittedAt || null,
      verificationStartedAt: questionResult.verificationStartedAt || null,
      verificationCompletedAt: questionResult.verificationCompletedAt || null,
      verificationError: questionResult.verificationError || "",
      score: verified ? questionResult.score : null,
      passed: verified ? questionResult.passed : null,
      failed: verified ? questionResult.failed : null,
      total: questionResult.total,
      executionTime: verified ? questionResult.executionTime : null,
      memoryUsed: verified ? questionResult.memoryUsed : null,
      timeToSolve: questionResult.timeToSolve,
      output: "",
      error: sanitizeParticipantExecutionError(
        questionResult.status,
        questionResult.error,
      ),
      passed: verified ? passed : null,
      failed: verified ? failed : null,
      results,
    },
    status: questionResult.status,
    verificationStatus:
      questionResult.verificationStatus || (verified ? "VERIFIED" : null),
    score: verified ? questionResult.score : null,
    passed: verified ? questionResult.passed : null,
    failed: verified ? questionResult.failed : null,
    total: questionResult.total,
    executionTime: questionResult.executionTime,
    memoryUsed: questionResult.memoryUsed,
    totalScore: officialSubmissionFinal ? currentSubmission.totalScore : null,
    totalPassed: officialSubmissionFinal ? currentSubmission.totalPassed : null,
    totalFailed: officialSubmissionFinal ? currentSubmission.totalFailed : null,
    submissionStatus: currentSubmission.status,
    allCompleted: officialSubmissionFinal,
  };
}

export async function finalizeDesktopLocalSubmission(req, res) {
  let nonceClaim = null;
  try {
    const { roomCode } = req.params;
    const { transcript, transcriptHash } = req.body || {};
    if (!/^[A-Z0-9]{6}$/i.test(roomCode || "")) {
      return res.status(400).json({ error: "A valid battle room code is required." });
    }
    if (!transcript || typeof transcript !== "object" || Array.isArray(transcript)) {
      return res.status(400).json({ error: "A local execution transcript is required." });
    }
    if (transcript.executionProtocolVersion !== LOCAL_EXECUTION_PROTOCOL_VERSION) {
      return res.status(400).json({ error: "The execution protocol version is unsupported." });
    }

    const room = await BattleRoom.findOne({
      roomCode: roomCode.toUpperCase(),
      isActive: true,
      isDeleted: false,
    }).lean();
    if (!room) return res.status(404).json({ error: "Battle room not found." });

    const submission = await BattleRoomSubmission.findOne({
      roomId: room._id,
      userId: req.userId,
    }).lean();
    if (!submission) {
      return res.status(403).json({ error: "You have not joined this battle." });
    }
    if (submission.status === "DISQUALIFIED") {
      return res.status(403).json({ error: "You have been disqualified." });
    }

    const question = room.questions.find(
      (candidate) => String(candidate._id) === transcript.challengeId,
    );
    if (!question) {
      return res.status(404).json({ error: "Question not found in this room." });
    }
    const questionIndex = submission.questionResults.findIndex(
      (result) => String(result.questionId) === transcript.challengeId,
    );
    if (questionIndex < 0) {
      return res.status(403).json({ error: "Question is not assigned to your submission." });
    }

    const previous = submission.questionResults[questionIndex];
    if (submission.status === "COMPLETED" || previous.executionId) {
      return res.status(409).json({
        error: "This local execution has already been finalized.",
        code: "DUPLICATE_FINALIZATION",
      });
    }

    const { challengeVersion, testSetVersion, testCases } =
      getQuestionExecutionVersions(question);
    const sourceHash = transcript.sourceHash;
    const nonceResource =
      `${room._id}:${submission._id}:${question._id}:${sourceHash}:${transcript.executionId}:${challengeVersion}:${testSetVersion}:${DESKTOP_CLIENT_VERSION}:${DESKTOP_ENGINE_VERSION}`;
    if (typeof transcript.nonce !== "string" || !/^[a-f\d]{64}$/i.test(transcript.nonce)) {
      return res.status(400).json({ error: "A valid execution grant is required." });
    }
    if (!isCodeExecutionAllowed(room)) {
      const windowState = getRoomWindowState(room);
      return res.status(403).json({
        error:
          windowState.state === ROOM_WINDOW_STATE.NOT_STARTED
            ? "Challenge has not started yet."
            : "Time is up! The battle has ended.",
        windowState: windowState.state,
        serverTime: windowState.now.toISOString(),
      });
    }

    const validation = validateLocalExecutionTranscript({
      transcript,
      transcriptHash,
      expected: {
        executionId: transcript.executionId,
        assessmentId: String(room._id),
        submissionId: String(submission._id),
        challengeId: String(question._id),
        challengeVersion,
        sourceHash,
        nonce: transcript.nonce,
        clientVersion: DESKTOP_CLIENT_VERSION,
        engineVersion: DESKTOP_ENGINE_VERSION,
        testSetVersion,
        testCount: testCases.length,
        allowedClientVersion: DESKTOP_CLIENT_VERSION,
        allowedEngineVersion: DESKTOP_ENGINE_VERSION,
      },
    });

    nonceClaim = await Nonce.claimDesktopSubmission(
      req.userId,
      transcript.nonce,
      nonceResource,
    );
    if (!nonceClaim.nonce || !nonceClaim.claimed) {
      return res.status(409).json({
        error: "The local execution grant is invalid, expired, or already used.",
        code: "EXECUTION_GRANT_REJECTED",
      });
    }

    const submittedAt = new Date();
    const resultDetails = validation.results.map((result, index) => ({
      testCase: index + 1,
      status: result.status,
      executionTime: result.executionTime,
      memoryUsed: result.memoryUsed,
    }));
    const passed = validation.passed;
    const total = validation.total;
    const failed = total - passed;
    const score = calculateQuestionScore(
      Number(question.points) || 0,
      passed,
      total,
    );
    const timeToSolve = Math.max(
      0,
      Math.floor((submittedAt - new Date(submission.startTime)) / 1000),
    );
    const result = {
      ...previous,
      revision: (previous.revision || 0) + 1,
      runAttempts: previous.runAttempts || 0,
      submitAttempts: (previous.submitAttempts || 0) + 1,
      executionId: transcript.executionId,
      sourceHash,
      executionMode: "DESKTOP_LOCAL",
      transcriptHash: transcriptHash.toLowerCase(),
      clientVersion: transcript.clientVersion,
      engineVersion: transcript.engineVersion,
      executionProtocolVersion: transcript.executionProtocolVersion,
      riskSignals: validation.riskSignals,
      riskScore: validation.riskScore,
      riskLevel: validation.riskLevel,
      executionTranscript: transcript,
      code: "",
      language: "java",
      status: validation.status,
      verificationStatus: "VERIFIED",
      verificationSubmittedAt: submittedAt,
      verificationStartedAt: new Date(transcript.startTime),
      verificationCompletedAt: new Date(transcript.endTime),
      verificationError: "",
      verificationAttempts: 1,
      verificationTestCases: [],
      verificationSignature: null,
      verificationPoints: 0,
      score,
      passed,
      failed,
      total,
      executionTime: validation.durationMs,
      memoryUsed: Math.max(...validation.results.map((item) => item.memoryUsed), 0),
      timeToSolve,
      output: "",
      error: "",
      results: resultDetails,
    };
    delete result._id;

    const saved = await BattleRoomSubmission.updateOne(
      {
        _id: submission._id,
        status: { $in: ["PENDING", "PROCESSING"] },
        [`questionResults.${questionIndex}.revision`]: previous.revision || 0,
        [`questionResults.${questionIndex}.executionId`]: previous.executionId || "",
        [`questionResults.${questionIndex}.verificationStatus`]:
          previous.verificationStatus ?? null,
      },
      {
        $set: {
          [`questionResults.${questionIndex}`]: result,
          status: "PROCESSING",
        },
        $inc: {
          totalScore: score - (previous.score || 0),
          totalPassed: passed - (previous.passed || 0),
          totalFailed: failed - (previous.failed || 0),
        },
      },
    );
    if (saved.matchedCount !== 1) {
      await Nonce.releaseDesktopSubmission(
        nonceClaim.nonce._id,
        nonceClaim.claimId,
      );
      nonceClaim = null;
      return res.status(409).json({
        error: "The submission changed while the local result was being finalized.",
        code: "SUBMISSION_STATE_CHANGED",
      });
    }

    const completedGrant = await Nonce.completeDesktopSubmission(
      nonceClaim.nonce._id,
      nonceClaim.claimId,
    );
    if (!completedGrant) {
      console.error("[LocalSubmission] Result saved but the execution grant could not be finalized.", {
        executionId: transcript.executionId,
        requestId: req.requestId || "",
      });
    }
    nonceClaim = null;
    await finalizeBattleRoomSubmission(String(submission._id));
    const currentSubmission = await BattleRoomSubmission.findById(submission._id).lean();
    if (currentSubmission?.status === "COMPLETED") {
      try {
        await AssessmentIntegritySession.updateMany(
          {
            assessmentType: "BATTLE_ROOM",
            assessmentId: room._id,
            userId: req.userId,
            finalizedAt: null,
          },
          { $set: { finalizedAt: new Date() } },
        );
      } catch (error) {
        console.error("[AssessmentIntegrity] Could not finalize Battle Room event sessions:", {
          message: error.message,
          submissionId: String(submission._id),
        });
      }
    }
    logBattleRoomSubmissionEvent("local_submission_finalized", {
      executionId: transcript.executionId,
      submissionId: String(submission._id),
      userId: String(req.userId),
      riskSignals: validation.riskSignals,
      requestId: req.requestId || "",
    });
    return res.status(201).json(
      buildParticipantSubmissionResponse(
        result,
        currentSubmission,
        testCases.length,
      ),
    );
  } catch (error) {
    if (nonceClaim?.claimed && nonceClaim.nonce) {
      await Nonce.releaseDesktopSubmission(
        nonceClaim.nonce._id,
        nonceClaim.claimId,
      );
    }
    console.error("Finalize local Battle Room submission error:", {
      message: error?.message || String(error),
      requestId: req.requestId || "",
    });
    return res.status(error instanceof TypeError ? 400 : 500).json({
      error: error.message || "Could not finalize the local execution result.",
    });
  }
}

/**
 * LOCAL-ONLY SUBMIT (Battle Room)
 * POST /api/battle-rooms/:roomCode/submit-local
 *
 * The participant's code ran in their local engine. Only the finished result
 * is sent here, wrapped in an encrypted + HMAC-signed envelope created by the
 * desktop/client helper (see localResultEnvelope.js). The server NEVER runs
 * the source and NEVER trusts aggregate score fields from the client: it
 * normalizes the per-test statuses, computes the score itself, and merges it
 * exactly like a server-verified result.
 */
export async function submitLocalQuestionResult(req, res) {
  try {
    const { roomCode } = req.params;
    const { envelope, mac, code: suppliedCode, language } = req.body || {};
    if (!/^[A-Z0-9]{6}$/i.test(roomCode || "")) {
      return res.status(400).json({ error: "A valid battle room code is required." });
    }
    if (typeof suppliedCode !== "string" || !suppliedCode.trim() || suppliedCode.length > 50_000) {
      return res.status(400).json({
        error: "A valid Java source (1 to 50000 characters) is required.",
      });
    }
    const lang = String(language || "java").toLowerCase();
    if (!isValidLanguage(lang)) {
      return res.status(400).json({ error: "Only Java is supported in battle rooms." });
    }

    const room = await BattleRoom.findOne({
      roomCode: roomCode.toUpperCase(),
      isActive: true,
      isDeleted: false,
    })
      .select(
        "_id createdBy status isDeleted startTime endTime questions roomCode title",
      )
      .lean();
    if (!room) return res.status(404).json({ error: "Battle room not found." });

    if (!isCodeExecutionAllowed(room)) {
      const windowState = getRoomWindowState(room);
      return res.status(403).json({
        error:
          windowState.state === ROOM_WINDOW_STATE.NOT_STARTED
            ? "Challenge has not started yet."
            : "Time is up! The battle has ended.",
        windowState: windowState.state,
        serverTime: windowState.now.toISOString(),
      });
    }

    const submission = await BattleRoomSubmission.findOne({
      roomId: room._id,
      userId: req.userId,
    });
    if (!submission) {
      return res
        .status(403)
        .json({ error: "You haven't joined this battle yet." });
    }
    if (submission.status === "DISQUALIFIED") {
      return res
        .status(403)
        .json({ error: "You have been disqualified. Your score is 0." });
    }
    if (submission.status === "COMPLETED") {
      return res.status(409).json({
        error:
          "You have already completed this battle and cannot attempt again.",
      });
    }

    const payload = openLocalResultEnvelope({
      userId: req.userId,
      envelope,
      mac,
      expectedKind: "BATTLE_ROOM",
    });

    const question = room.questions.find(
      (candidate) => String(candidate._id) === String(payload.questionId || ""),
    );
    if (!question) {
      return res.status(404).json({ error: "Question not found in this room." });
    }

    const questionIndex = submission.questionResults.findIndex(
      (result) => String(result.questionId) === String(question._id),
    );
    if (questionIndex < 0) {
      return res
        .status(403)
        .json({ error: "Question is not assigned to your submission." });
    }
    const previous = submission.questionResults[questionIndex];

    const sourceHash = computeSourceHash(suppliedCode);
    if (payload.sourceHash && payload.sourceHash !== sourceHash) {
      return res.status(400).json({
        error: "Submission payload does not match the submitted source.",
      });
    }
    if (previous.verificationStatus === "VERIFIED") {
      return res.status(409).json({
        error: "This question has already been submitted.",
        code: "QUESTION_ALREADY_SUBMITTED",
      });
    }

    const testCases = getLocalQuestionTestCases(question);
    if (testCases.length === 0 || testCases.length > 50) {
      return res.status(422).json({
        error: "The configured test cases exceed the supported execution limits.",
      });
    }

    let validation;
    try {
      validation = normalizeLocalResult({
        result: payload.result,
        expectedTestCount: testCases.length,
      });
    } catch (error) {
      if (error instanceof LocalResultEnvelopeError) {
        return res.status(400).json({ error: error.message });
      }
      throw error;
    }

    const submittedAt = new Date();
    const resultDetails = validation.results.map((result, index) => ({
      testCase: index + 1,
      status: result.status,
      executionTime: result.executionTime,
      memoryUsed: result.memoryUsed,
    }));
    const passed = validation.passed;
    const total = validation.total;
    const failed = validation.failed;
    const score = calculateQuestionScore(
      Number(question.points) || 0,
      passed,
      total,
    );
    const timeToSolve = Math.max(
      0,
      Math.floor((submittedAt - new Date(submission.startTime)) / 1000),
    );
    const result = {
      ...previous,
      questionId: question._id,
      questionTitle: question.title,
      revision: (previous.revision || 0) + 1,
      runAttempts: previous.runAttempts || 0,
      submitAttempts: (previous.submitAttempts || 0) + 1,
      sourceHash,
      executionMode: "DESKTOP_LOCAL",
      code: suppliedCode,
      language: lang,
      status: validation.status,
      verificationStatus: "VERIFIED",
      verificationSubmittedAt: submittedAt,
      verificationStartedAt: null,
      verificationCompletedAt: submittedAt,
      verificationError: "",
      verificationAttempts: 1,
      verificationTestCases: [],
      verificationSignature: null,
      verificationPoints: 0,
      score,
      passed,
      failed,
      total,
      executionTime: validation.executionTime,
      memoryUsed: validation.memoryUsed,
      timeToSolve,
      output: "",
      error: "",
      results: resultDetails,
    };
    delete result._id;

    const saved = await BattleRoomSubmission.updateOne(
      {
        _id: submission._id,
        status: { $in: ["PENDING", "PROCESSING"] },
        [`questionResults.${questionIndex}.revision`]: previous.revision || 0,
        [`questionResults.${questionIndex}.code`]: previous.code || "",
      },
      {
        $set: {
          [`questionResults.${questionIndex}`]: result,
          status: "PROCESSING",
        },
        $inc: {
          totalScore: score - (previous.score || 0),
          totalPassed: passed - (previous.passed || 0),
          totalFailed: failed - (previous.failed || 0),
        },
      },
    );
    if (saved.matchedCount !== 1) {
      return res.status(409).json({
        error: "The submission changed while the local result was being saved.",
        code: "SUBMISSION_STATE_CHANGED",
      });
    }

    await finalizeBattleRoomSubmission(String(submission._id));
    const currentSubmission = await BattleRoomSubmission.findById(
      submission._id,
    ).lean();
    if (currentSubmission?.status === "COMPLETED") {
      try {
        await AssessmentIntegritySession.updateMany(
          {
            assessmentType: "BATTLE_ROOM",
            assessmentId: room._id,
            userId: req.userId,
            finalizedAt: null,
          },
          { $set: { finalizedAt: new Date() } },
        );
      } catch (error) {
        console.error("[AssessmentIntegrity] Could not finalize Battle Room event sessions:", {
          message: error.message,
          submissionId: String(submission._id),
        });
      }
    }
    logBattleRoomSubmissionEvent("local_result_submitted", {
      questionId: String(question._id),
      submissionId: String(submission._id),
      userId: String(req.userId),
      passed,
      total,
      requestId: req.requestId || "",
    });
    return res.status(201).json(
      buildParticipantSubmissionResponse(result, currentSubmission, total),
    );
  } catch (error) {
    if (error instanceof LocalResultEnvelopeError) {
      return res.status(400).json({ error: error.message });
    }
    console.error("Submit local Battle Room result error:", {
      message: error?.message || String(error),
      requestId: req.requestId || "",
    });
    return res.status(error instanceof TypeError ? 400 : 500).json({
      error: error.message || "Could not save the local execution result.",
    });
  }
}

/**
 * Robustly parse date, time, and timezone parameters into UTC Date objects.
 *
 * IMPORTANT: Room scheduling is ALWAYS stored as UTC Date objects in MongoDB.
 * Comparison with server time `new Date()` is timezone-safe because both are
 * in UTC epoch milliseconds, regardless of browser or server timezone.
 *
 * Timezone string is stored for reference only (for the UI to display back to
 * the creator what timezone they selected), but is never used for access
 * control decisions. All access decisions use UTC Date comparison only.
 *
 * Handles:
 * 1. ISO 8601 timestamps (direct pass-through)
 * 2. Date picker + time string inputs with timezone conversion
 *    Examples: "2026-01-15", "03:30 PM", "15:30" (24h), timezone="Asia/Kolkata"
 */
function parseSchedule({
  startDate,
  endDate,
  startTime,
  endTime,
  scheduledDate,
  scheduledStartTime,
  scheduledEndTime,
  timezone = "UTC",
  durationMinutes = 60,
}) {
  const now = new Date();
  const tz = timezone || "UTC";

  // 1. Direct ISO 8601 strings or timestamp inputs (highest priority)
  const scheduledStart = startDate || startTime;
  const scheduledEnd = endDate || endTime;
  if (scheduledStart || scheduledEnd) {
    if (!scheduledStart || !scheduledEnd) {
      throw new Error("Both scheduled start and end timestamps are required.");
    }
    const s = new Date(scheduledStart);
    const e = new Date(scheduledEnd);
    if (isNaN(s.getTime()) || isNaN(e.getTime())) {
      throw new Error("Scheduled start and end timestamps must be valid.");
    }
    if (e <= s) {
      throw new Error("Scheduled end time must be after the start time.");
    }
    return { start: s, end: e, timezone: tz };
  }

  // 2. Scheduled Date + Time string inputs (date picker workflow)
  if (scheduledDate || scheduledStartTime || scheduledEndTime) {
    if (!scheduledDate || !scheduledStartTime || !scheduledEndTime) {
      throw new Error(
        "A scheduled battle requires a date, start time, and end time.",
      );
    }
    const parseTimeString = (dateStr, timeStr) => {
      const trimmed = (timeStr || "").trim();
      // Match "3:30 PM", "3:30", "15:30", "15:30 PM" (12h and 24h formats)
      const match = trimmed.match(/^(\d{1,2}):(\d{2})(?:\s*([aApP][mM]))?$/);
      if (!match) return null;
      let hours = parseInt(match[1], 10);
      const minutes = parseInt(match[2], 10);
      const meridiem = match[3] ? match[3].toUpperCase() : null;
      if (
        minutes > 59 ||
        hours > (meridiem ? 12 : 23) ||
        (hours < 1 && meridiem)
      ) {
        return null;
      }

      // Convert 12-hour to 24-hour if meridiem is specified
      if (meridiem === "PM" && hours < 12) hours += 12;
      if (meridiem === "AM" && hours === 12) hours = 0;

      const pad = (n) => String(n).padStart(2, "0");
      // ISO format: YYYY-MM-DDTHH:mm:ss
      const localIso = `${dateStr}T${pad(hours)}:${pad(minutes)}:00`;

      // Handle known timezones directly
      if (tz === "UTC") {
        return new Date(`${localIso}Z`);
      }
      if (tz === "Asia/Kolkata" || tz === "IST") {
        // IST is UTC+05:30
        return new Date(`${localIso}+05:30`);
      }

      // For other timezones, use Intl API to get offset (best-effort)
      try {
        const targetDate = new Date(`${dateStr}T12:00:00Z`);
        const formatter = new Intl.DateTimeFormat("en-US", {
          timeZone: tz,
          timeZoneName: "longOffset",
        });
        const parts = formatter.formatToParts(targetDate);
        const tzPart = parts.find((p) => p.type === "timeZoneName");
        // Extract offset like "GMT+05:30" or "GMT-08:00"
        const offsetMatch = tzPart?.value?.match(/GMT([+-]\d{2}):(\d{2})/);
        if (offsetMatch) {
          return new Date(`${localIso}${offsetMatch[1]}:${offsetMatch[2]}`);
        }
      } catch (err) {
        // Intl API failed, fall through to default
      }

      // Fallback: treat as UTC if we can't determine offset
      return new Date(`${localIso}Z`);
    };

    const s = parseTimeString(scheduledDate, scheduledStartTime);
    const e = parseTimeString(scheduledDate, scheduledEndTime);

    if (!s || !e || isNaN(s.getTime()) || isNaN(e.getTime())) {
      throw new Error("Enter a valid scheduled date, start time, and end time.");
    }
    if (e <= s) {
      throw new Error("Scheduled end time must be after the start time.");
    }
    return { start: s, end: e, timezone: tz };
  }

  // 3. Fallback: No schedule provided. Start immediately with given duration.
  const start = now;
  const end = new Date(now.getTime() + (durationMinutes || 60) * 60 * 1000);
  return { start, end, timezone: tz };
}

/**
 * Shared execution helper for authoring-format questions.
 * Uses the stored structured signature for composition.
 * Stateless: only touches the execution engine, never the DB.
 */
async function executeComposedQuestion(question, code, language, testCases) {
  const sig = question.signature;
  if (!sig || !sig.name) {
    throw new Error("Question has no valid function signature.");
  }
  const parsedSig = getStoredSignature(sig);
  const program = composeProgram(
    { signature: parsedSig, problemType: question.problemType || "array" },
    code,
    language,
    { isFullProgram: true },
  );
  return executionService.execute(program, testCases, language, {
    timeLimit: 5000,
    memoryLimit: 131072,
  });
}

/**
 * Generate fresh Java starter code from a question's signature.
 */
function generateFreshStarters(question) {
  if (!question.signature || !question.signature.name) return {};
  const sig = getStoredSignature(question.signature);
  return { java: composeStarterFile(sig, "java") };
}

export async function createRoom(req, res) {
  try {
    const {
      title,
      description,
      questions,
      maxParticipants,
      teamCapacity = 1,
      proctoring,
      scheduledDate,
      scheduledStartTime,
      scheduledEndTime,
      timezone,
      candidateAccess = "OPEN",
      allowedEmails,
      moderationAction = "DISQUALIFY",
      allowLeaderboard = true,
      allowReuse = true,
      // Legacy timestamp aliases remain accepted for existing clients.
      startDate: rawStartDate,
      endDate: rawEndDate,
      startTime: rawStartTime,
      endTime: rawEndTime,
    } = req.body;
    const userId = req.userId;

    // Only Primary Admins (organisation accounts) may create battles.
    if (req.user?.role !== "ADMIN" && req.user?.creatorType !== "ORGANIZATION") {
      return res.status(403).json({
        error: "Only organisation accounts (primary admins) can create battles.",
      });
    }

    if (!["OPEN", "ALLOWLIST"].includes(candidateAccess)) {
      return res.status(400).json({ error: "candidateAccess must be OPEN or ALLOWLIST." });
    }
    if (!["FLAG", "DISQUALIFY"].includes(moderationAction) ||
      typeof allowLeaderboard !== "boolean" ||
      typeof allowReuse !== "boolean") {
      return res.status(400).json({ error: "Room moderation and rules settings are invalid." });
    }
    let normalizedAllowedEmails;
    try {
      normalizedAllowedEmails = normalizeAllowedEmails(allowedEmails);
    } catch (error) {
      return res.status(400).json({ error: error.message });
    }
    if (candidateAccess === "ALLOWLIST" && normalizedAllowedEmails.length === 0) {
      return res.status(400).json({ error: "An allowlisted room must include at least one candidate email." });
    }

    if (
      typeof title !== "string" ||
      !title.trim() ||
      title.trim().length > 120 ||
      !Array.isArray(questions) ||
      questions.length === 0
    ) {
      return res
        .status(400)
        .json({
          error:
            "A title of at most 120 characters and at least one question are required.",
        });
    }

    if (questions.length > 20) {
      return res
        .status(400)
        .json({ error: "Maximum 20 questions per battle room." });
    }

    if (
      maxParticipants !== undefined &&
      (!Number.isInteger(maxParticipants) || maxParticipants < 1)
    ) {
      return res
        .status(400)
        .json({ error: "Maximum participants must be a positive whole number." });
    }
    if (!Number.isInteger(teamCapacity) || teamCapacity < 1 || teamCapacity > 5) {
      return res.status(400).json({ error: "Participants per team must be from 1 to 5." });
    }
    let normalizedProctoring;
    try {
      normalizedProctoring = normalizeProctoringSettings(proctoring);
    } catch (error) {
      return res.status(400).json({ error: error.message });
    }

    const calendarScheduleProvided = Boolean(
      scheduledDate || scheduledStartTime || scheduledEndTime,
    );
    const directScheduleProvided = Boolean(
      rawStartDate || rawEndDate || rawStartTime || rawEndTime,
    );
    if (!calendarScheduleProvided && !directScheduleProvided) {
      return res.status(400).json({
        error: "A battle date, start time, and end time are required.",
      });
    }
    if (calendarScheduleProvided && directScheduleProvided) {
      return res.status(400).json({
        error:
          "Provide either calendar schedule fields or start/end timestamps, not both.",
      });
    }

    const roomLanguages = ["java"];

    // Validate each question
    for (let i = 0; i < questions.length; i++) {
      const q = questions[i];
      if (
        !q ||
        typeof q.title !== "string" ||
        !q.title.trim() ||
        typeof q.description !== "string" ||
        !q.description.trim()
      ) {
        return res.status(400).json({
          error: `Question ${i + 1} must have a title and description.`,
        });
      }
      const testCases = getRoomQuestionTestCases(q);
      if (testCases.length === 0 || testCases.length > 50) {
        return res.status(400).json({
          error: `Question ${i + 1} must have between one and 50 test cases.`,
        });
      }
      for (const tc of testCases) {
        if (
          !tc ||
          typeof tc.input !== "string" ||
          tc.expectedOutput === undefined ||
          tc.expectedOutput === null
        ) {
          return res.status(400).json({
            error: `Question ${i + 1} has invalid test case format.`,
          });
        }
        const hasParameterValues =
          tc.parameterValues &&
          typeof tc.parameterValues === "object" &&
          Object.keys(tc.parameterValues).length > 0;
        if (tc.input.trim() === "" && !hasParameterValues) {
          return res.status(400).json({
            error: `Question ${i + 1} has a test case with no input values.`,
          });
        }
        if (
          tc.input.trim() === "" &&
          resolveTestCaseInput(tc, q.signature || null).trim() === ""
        ) {
          return res.status(400).json({
            error: `Question ${i + 1} has a test case with no input values.`,
          });
        }
        if (String(tc.expectedOutput ?? "").trim() === "") {
          return res.status(400).json({
            error: `Question ${i + 1} has a test case with no expected output. Generate expected outputs from the reference solution first.`,
          });
        }
      }
    }

    // Generate a room code that is unique across ALL rooms, including
    // soft-deleted ones, because the schema enforces a global unique index on
    // roomCode. Checking only live rooms could produce a code that collides
    // with a deleted room and fail at save time.
    let roomCode = generateRoomCode();
    let attempts = 0;
    while (
      await BattleRoom.exists({ roomCode }) &&
      attempts < 20
    ) {
      roomCode = generateRoomCode();
      attempts++;
    }

    if (attempts >= 20) {
      return res.status(500).json({
        error: "Failed to generate unique room code. Please try again.",
      });
    }

    // Process each question: store structured signature, generate fresh starter code
    const processedQuestions = [];
    for (const q of questions) {
      let starterCodeByLanguage = q.starterCodeByLanguage || {};
      let functionName = q.functionName || "";
      let signature = q.signature || null;

      // If a raw functionSignature is provided, parse it into structured signature.
      if (q.functionSignature && !signature) {
        const sigResult = validateSignature(q.functionSignature);
        if (sigResult.valid) {
          signature = sigResult.parsed;
          functionName = sigResult.parsed.name;
        }
      }

      // Generate fresh starter code from signature (never persisted — generated on room read)
      if (signature && signature.name) {
        functionName = signature.name;
        starterCodeByLanguage = {}; // Fresh starters will be generated on room read
      }

      const testCases = getRoomQuestionTestCases(q).map((tc) => ({
        input: resolveTestCaseInput(tc, signature),
        expectedOutput: tc.expectedOutput,
        description: tc.description || "",
        parameterValues: tc.parameterValues || null,
        isHidden: Boolean(tc.isHidden),
      }));
      processedQuestions.push({
        title: q.title.trim(),
        description: q.description.trim(),
        explanation: q.explanation || "",
        constraints: q.constraints || "",
        difficulty: normalizeQuestionDifficulty(q.difficulty),
        category: q.category || "Custom",
        tags: q.tags || [],
        examples: q.examples || [],
        hints: q.hints || [],
        signature: signature,
        starterCode:
          q.starterCode ||
          starterCodeByLanguage["java"] ||
          "",
        starterCodeByLanguage, // Will be populated on read with fresh starters
        testCases,
        points: q.points || 100,
        problemType: normalizeQuestionProblemType(q.problemType),
        functionSignature: q.functionSignature || "",
        functionName,
        expectedOutputSource: q.expectedOutputSource || "manual",
        referenceSolution: q.referenceSolution || "",
        referenceSolutionLanguage: "java",
        wrapperByLanguage: q.wrapperByLanguage || {},
      });
    }

    const now = new Date();

    // Parse scheduled start/end into UTC Date objects using the shared helper
    let parsedStartTime;
    let parsedEndTime;
    try {
      ({ start: parsedStartTime, end: parsedEndTime } = parseSchedule({
        startDate: rawStartDate || null,
        endDate: rawEndDate || null,
        startTime: rawStartTime || null,
        endTime: rawEndTime || null,
        scheduledDate: scheduledDate || null,
        scheduledStartTime: scheduledStartTime || null,
        scheduledEndTime: scheduledEndTime || null,
        timezone: timezone || "UTC",
        durationMinutes: 1,
      }));
    } catch (error) {
      return res.status(400).json({ error: error.message });
    }

    const scheduledDurationMinutes = Math.ceil(
      (parsedEndTime.getTime() - parsedStartTime.getTime()) / 60000,
    );
    if (scheduledDurationMinutes < 1 || scheduledDurationMinutes > 2000 * 10080) {
      return res.status(400).json({
        error: "Scheduled battle duration is outside the supported range.",
      });
    }
    const { value: tValue, unit: tUnit } = toTimeLimit(scheduledDurationMinutes);

    const room = new BattleRoom({
      roomCode,
      title: title.trim(),
      description: description || "",
      createdBy: userId,
      questions: processedQuestions,
      languages: roomLanguages,
      candidateAccess,
      allowedEmails: normalizedAllowedEmails,
      timeLimit: tValue,
      timeLimitUnit: tUnit,
      status: "UPCOMING",
      isScheduled: true,
      maxParticipants: maxParticipants || 100,
      teamCapacity,
      proctoring: normalizedProctoring,
      moderationAction,
      allowLeaderboard,
      allowReuse,
      scheduledDate: scheduledDate || "",
      scheduledStartTime: scheduledStartTime || "",
      scheduledEndTime: scheduledEndTime || "",
      timezone: timezone || "UTC",
      startTime: parsedStartTime || null,
      endTime: parsedEndTime || null,
      startDate: parsedStartTime || null,
      endDate: parsedEndTime || null,
      expiresAt: new Date(now.getTime() + ONE_YEAR_MS),
    });

    let savedRoom;
    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        await room.save();
        savedRoom = room;
        break;
      } catch (saveError) {
        // A concurrent create may grab the same code between check and save.
        if (
          saveError?.code === 11000 &&
          saveError?.keyPattern?.roomCode &&
          attempt < 2
        ) {
          room.roomCode = generateRoomCode();
          continue;
        }
        throw saveError;
      }
    }

    return res.status(201).json({
      message: "Battle room created successfully!",
      room: savedRoom.toCreatorJSON(),
      roomKey: savedRoom.roomCode,
    });
  } catch (error) {
    console.error("Create battle room error:", error.message, error.stack);
    // Surface schema-validation reasons so the author can fix the question
    // instead of seeing a generic failure. Other errors stay generic.
    if (error?.name === "ValidationError" && error.errors) {
      const first = Object.values(error.errors)[0];
      if (first?.message) {
        return res.status(400).json({ error: first.message });
      }
    }
    return res.status(500).json({ error: "Failed to create battle room." });
  }
}

/**
 * Attach fresh starter code to a question object.
 */
function attachFreshStartersToQuestion(q) {
  if (q.signature && q.signature.name) {
    const freshStarters = generateFreshStarters(q);
    q.starterCodeByLanguage = freshStarters;
    q.starterCode =
      freshStarters["java"] ||
      freshStarters["java"] ||
      q.starterCode ||
      "";
  }
  return q;
}

// Reuse the immutable question set while requiring the owner to explicitly
// choose fresh restrictions for the new battle instance.
export async function reuseRoom(req, res) {
  try {
    const source = await BattleRoom.findOne({
      roomCode: req.params.roomCode.toUpperCase(),
      createdBy: req.userId,
      isDeleted: false,
    });
    if (!source)
      return res.status(404).json({ error: "Battle room not found." });
    if (!source.allowReuse)
      return res
        .status(403)
        .json({ error: "Reuse is disabled for this room." });
    const { timeLimit, timeLimitUnit, maxParticipants } = req.body;
    let roomCode = generateRoomCode();
    while (await BattleRoom.exists({ roomCode })) roomCode = generateRoomCode();
    const room = new BattleRoom({
      roomCode,
      title: source.title,
      description: source.description,
      createdBy: req.userId,
      questions: source.questions.map((question) => question.toObject()),
      timeLimit: timeLimit || source.timeLimit,
      timeLimitUnit: timeLimitUnit || source.timeLimitUnit,
      maxParticipants: maxParticipants || source.maxParticipants,
      languages: ["java"],
      moderationAction: "DISQUALIFY",
      allowLeaderboard: true,
      allowReuse: true,
      status: "UPCOMING",
      endDate: new Date(
        Date.now() +
          (timeLimit || source.timeLimit) *
            ({
              minutes: 60_000,
              hours: 3_600_000,
              days: 86_400_000,
              weeks: 604_800_000,
            }[timeLimitUnit || source.timeLimitUnit] || 60_000),
      ),
      expiresAt: new Date(Date.now() + ONE_YEAR_MS),
    });
    await room.save();
    return res.status(201).json({
      message: "Battle room reused.",
      room: room.toCreatorJSON(),
      roomKey: room.roomCode,
    });
  } catch (error) {
    console.error("Reuse battle room error:", error.message);
    return res.status(500).json({ error: "Failed to reuse battle room." });
  }
}

export async function startRoom(req, res) {
  try {
    const { roomCode } = req.params;
    const userId = req.userId;
    const organization = getOrganizationProfileName(req.user) || "Unspecified";

    const room = await BattleRoom.findOne({
      roomCode: roomCode.toUpperCase(),
      isActive: true,
      isDeleted: false,
    }).select("+allowedEmails");
    if (!room) {
      return res.status(404).json({ error: "Battle room not found." });
    }

    if (room.createdBy.toString() !== userId.toString()) {
      return res
        .status(403)
        .json({ error: "Only the room creator can start the battle." });
    }

    if (hasScheduledWindow(room)) {
      return res.status(400).json({
        error:
          "This battle is scheduled to run at its configured start and end times.",
      });
    }

    if (room.status !== "UPCOMING") {
      return res
        .status(400)
        .json({ error: "Battle room has already started or ended." });
    }

    const now = new Date();
    const durationMinutes = room.getDurationMinutes();
    room.status = "ACTIVE";
    room.startTime = now;
    room.endTime = new Date(now.getTime() + durationMinutes * 60 * 1000);
    room.startDate = room.startTime;
    room.endDate = room.endTime;
    await room.save();
    warmUpJudgeEngine();

    // Auto-join the creator so they can submit solutions and get a score.
    const existingCreatorSubmission = await BattleRoomSubmission.findOne({
      roomId: room._id,
      userId,
    });
    if (!existingCreatorSubmission) {
      const creatorSubmission = new BattleRoomSubmission({
        roomId: room._id,
        userId,
        participantName: req.user?.name || "Participant",
        participantOrganization: organization,
        questionResults: room.questions.map((q) => ({
          questionId: q._id,
          questionTitle: q.title,
          status: "PENDING",
          score: 0,
          passed: 0,
          failed: 0,
          total: getRoomQuestionTestCases(q).length,
        })),
        totalQuestions: room.questions.length,
        status: "PENDING",
        startTime: now,
      });
      await creatorSubmission.save();
      await BattleRoom.findByIdAndUpdate(room._id, {
        $inc: { participantCount: 1 },
      });
    }

    return res.status(200).json({
      message: "Battle room started!",
      room: room.toCreatorJSON(),
      roomKey: room.roomCode,
    });
  } catch (error) {
    console.error("Start battle room error:", error.message);
    return res.status(500).json({ error: "Failed to start battle room." });
  }
}

async function findOwnedEditableRoom(roomCode, userId) {
  const room = await BattleRoom.findOne({
    roomCode: String(roomCode || "").toUpperCase(),
    isActive: true,
    isDeleted: false,
  }).select("+allowedEmails");
  if (!room) return { error: "Battle room not found.", status: 404 };
  if (String(room.createdBy) !== String(userId)) {
    return { error: "Only the room creator can manage this battle room.", status: 403 };
  }
  if (
    room.status !== "UPCOMING" ||
    new Date(room.startDate || room.startTime || 0) <= new Date()
  ) {
    return { error: "Saved room content can be edited only before the room starts.", status: 409 };
  }
  const [submissionCount, participants] = await Promise.all([
    BattleRoomSubmission.countDocuments({ roomId: room._id }),
    Promise.resolve(room.participants || []),
  ]);
  if (submissionCount > 0 || participants.length > 0) {
    return { error: "Room content cannot be changed after a candidate has joined.", status: 409 };
  }
  return { room };
}

export async function getRoomForEdit(req, res) {
  try {
    const result = await findOwnedEditableRoom(req.params.roomCode, req.userId);
    if (!result.room) return res.status(result.status).json({ error: result.error });
    return res.json({ room: result.room.toEditJSON() });
  } catch (error) {
    console.error("Load battle room edit data error:", error.message);
    return res.status(500).json({ error: "Could not load saved room for editing." });
  }
}

export async function updateRoom(req, res) {
  try {
    const result = await findOwnedEditableRoom(req.params.roomCode, req.userId);
    if (!result.room) return res.status(result.status).json({ error: result.error });
    const room = result.room;
    const {
      title,
      description,
      questions,
      maxParticipants,
      teamCapacity = room.teamCapacity || 1,
      proctoring,
      startDate,
      endDate,
      timezone,
      candidateAccess = "OPEN",
      allowedEmails,
      moderationAction = "DISQUALIFY",
      allowLeaderboard = true,
      allowReuse = true,
    } = req.body || {};
    if (
      typeof title !== "string" ||
      !title.trim() ||
      title.trim().length > 120 ||
      !Array.isArray(questions) ||
      questions.length < 1 ||
      questions.length > 20
    ) {
      return res.status(400).json({
        error: "A title of at most 120 characters and between 1 and 20 questions are required.",
      });
    }
    if (
      !Number.isInteger(maxParticipants) ||
      maxParticipants < Math.max(1, room.participantCount || 0)
    ) {
      return res.status(400).json({
        error: "Maximum participants must be a whole number no lower than the current participant count.",
      });
    }
    if (!Number.isInteger(teamCapacity) || teamCapacity < 1 || teamCapacity > 5) {
      return res.status(400).json({ error: "Participants per team must be from 1 to 5." });
    }
    let normalizedProctoring;
    try {
      normalizedProctoring = normalizeProctoringSettings(proctoring);
    } catch (error) {
      return res.status(400).json({ error: error.message });
    }
    if (!["OPEN", "ALLOWLIST"].includes(candidateAccess)) {
      return res.status(400).json({ error: "candidateAccess must be OPEN or ALLOWLIST." });
    }
    if (!["FLAG", "DISQUALIFY"].includes(moderationAction) ||
      typeof allowLeaderboard !== "boolean" ||
      typeof allowReuse !== "boolean") {
      return res.status(400).json({ error: "Room moderation and rules settings are invalid." });
    }
    let normalizedAllowedEmails;
    try {
      normalizedAllowedEmails = normalizeAllowedEmails(allowedEmails);
    } catch (error) {
      return res.status(400).json({ error: error.message });
    }
    if (candidateAccess === "ALLOWLIST" && normalizedAllowedEmails.length === 0) {
      return res.status(400).json({ error: "An allowlisted room must include at least one candidate email." });
    }

    const processedQuestions = [];
    for (let index = 0; index < questions.length; index += 1) {
      const question = questions[index];
      const testCases = getRoomQuestionTestCases(question);
      if (
        !question ||
        typeof question.title !== "string" ||
        !question.title.trim() ||
        typeof question.description !== "string" ||
        !question.description.trim() ||
        testCases.length === 0 ||
        testCases.length > 50
      ) {
        return res.status(400).json({
          error: `Question ${index + 1} needs a title, description, and between one and 50 test cases.`,
        });
      }
      for (const testCase of testCases) {
        if (
          !testCase ||
          typeof testCase.input !== "string" ||
          testCase.expectedOutput === undefined ||
          testCase.expectedOutput === null
        ) {
          return res.status(400).json({ error: `Question ${index + 1} has an invalid test case.` });
        }
        if (
          testCase.input.trim() === "" &&
          resolveTestCaseInput(testCase, question.signature || null).trim() === ""
        ) {
          return res.status(400).json({
            error: `Question ${index + 1} has a test case with no input values.`,
          });
        }
        if (String(testCase.expectedOutput ?? "").trim() === "") {
          return res.status(400).json({
            error: `Question ${index + 1} has a test case with no expected output. Generate expected outputs from the reference solution first.`,
          });
        }
      }
      let signature = question.signature || null;
      let functionName = question.functionName || "";
      let starterCodeByLanguage = question.starterCodeByLanguage || {};
      if (question.functionSignature && !signature) {
        const signatureResult = validateSignature(question.functionSignature);
        if (!signatureResult.valid) {
          return res.status(400).json({ error: `Question ${index + 1} has an invalid function signature.` });
        }
        signature = signatureResult.parsed;
        functionName = signature.name;
      }
      if (signature?.name) {
        functionName = signature.name;
        starterCodeByLanguage = {};
      }
      const normalizedTestCases = testCases.map((testCase) => ({
        input: resolveTestCaseInput(testCase, signature),
        expectedOutput: testCase.expectedOutput,
        description: testCase.description || "",
        parameterValues: testCase.parameterValues || null,
        isHidden: Boolean(testCase.isHidden),
      }));
      processedQuestions.push({
        title: question.title.trim(),
        description: question.description.trim(),
        explanation: question.explanation || "",
        constraints: question.constraints || "",
        difficulty: normalizeQuestionDifficulty(question.difficulty),
        category: question.category || "Custom",
        tags: question.tags || [],
        examples: question.examples || [],
        hints: question.hints || [],
        signature,
        starterCode: question.starterCode || starterCodeByLanguage.java || "",
        starterCodeByLanguage,
        testCases: normalizedTestCases,
        points: question.points || 100,
        problemType: normalizeQuestionProblemType(question.problemType),
        functionSignature: question.functionSignature || "",
        functionName,
        expectedOutputSource: question.expectedOutputSource || "manual",
        referenceSolution: question.referenceSolution || "",
        referenceSolutionLanguage: "java",
        wrapperByLanguage: question.wrapperByLanguage || {},
      });
    }

    let schedule;
    try {
      schedule = parseSchedule({
        startDate: startDate || null,
        endDate: endDate || null,
        timezone: timezone || room.timezone || "UTC",
        durationMinutes: 1,
      });
    } catch (error) {
      return res.status(400).json({ error: error.message });
    }
    const start = new Date(schedule.start);
    const end = new Date(schedule.end);
    const now = new Date();
    const durationMinutes = Math.ceil((end.getTime() - start.getTime()) / 60000);
    if (start <= now || durationMinutes < 1 || durationMinutes > 2000 * 10080) {
      return res.status(400).json({ error: "Choose a future schedule within the supported duration." });
    }
    const { value: timeLimitValue, unit: timeLimitUnit } =
      toTimeLimit(durationMinutes);
    room.title = title.trim();
    room.description = typeof description === "string" ? description : "";
    room.questions = processedQuestions;
    room.maxParticipants = maxParticipants;
    room.teamCapacity = teamCapacity;
    room.proctoring = normalizedProctoring;
    room.candidateAccess = candidateAccess;
    room.allowedEmails = normalizedAllowedEmails;
    room.moderationAction = moderationAction;
    room.allowLeaderboard = allowLeaderboard;
    room.allowReuse = allowReuse;
    room.timezone = timezone || room.timezone || "UTC";
    room.scheduledDate = "";
    room.scheduledStartTime = "";
    room.scheduledEndTime = "";
    room.startTime = start;
    room.endTime = end;
    room.startDate = start;
    room.endDate = end;
    room.timeLimit = timeLimitValue;
    room.timeLimitUnit = timeLimitUnit;
    await room.save();
    return res.json({ message: "Battle room updated.", room: room.toCreatorJSON() });
  } catch (error) {
    console.error("Update battle room error:", error.message);
    return res.status(500).json({ error: "Could not update the saved battle room." });
  }
}

export async function getRoomParticipants(req, res) {
  try {
    const room = await BattleRoom.findOne({
      roomCode: String(req.params.roomCode || "").toUpperCase(),
      isActive: true,
      isDeleted: false,
    }).select("+allowedEmails");
    if (!room) return res.status(404).json({ error: "Battle room not found." });
    const isRoomCreator = String(room.createdBy) === String(req.userId);
    const isSuperAdmin = req.user?.role === "ADMIN";
    if (!isRoomCreator && !isSuperAdmin) {
      return res.status(403).json({ error: "Only the room creator or a super admin can view candidate access and participants." });
    }
    const participants = await BattleRoomSubmission.find({ roomId: room._id })
      .sort({ createdAt: 1 })
      .select("userId participantEmail participantName participantOrganization teamName status totalScore totalPassed totalFailed totalQuestions submittedAt startTime createdAt disqualifyReason")
      .lean();
    const [securitySubmissions, integritySessions] = await Promise.all([
      BattleRoomSubmission.find({ roomId: room._id })
        .select(
          "userId questionResults.questionId questionResults.executionId questionResults.sourceHash questionResults.executionMode questionResults.transcriptHash questionResults.clientVersion questionResults.engineVersion questionResults.executionProtocolVersion questionResults.riskSignals questionResults.riskScore questionResults.riskLevel questionResults.status questionResults.score questionResults.passed questionResults.total questionResults.executionTime +questionResults.executionTranscript",
        )
        .lean(),
      AssessmentIntegritySession.find({
        assessmentType: "BATTLE_ROOM",
        assessmentId: room._id,
      }).lean(),
    ]);
    const sessionsByUser = new Map();
    for (const session of integritySessions) {
      const userId = String(session.userId);
      const sessions = sessionsByUser.get(userId) || [];
      sessions.push(session);
      sessionsByUser.set(userId, sessions);
    }
    const participantNameByUser = new Map(
      participants.map((participant) => [
        String(participant.userId),
        participant.participantName,
      ]),
    );
    const sourceHashGroups = new Map();
    for (const submission of securitySubmissions) {
      for (const result of submission.questionResults || []) {
        if (
          result.executionMode !== "DESKTOP_LOCAL" ||
          !result.sourceHash ||
          ["PENDING", "PROCESSING"].includes(result.status)
        ) {
          continue;
        }
        const key = `${result.questionId}:${result.sourceHash}`;
        const matching = sourceHashGroups.get(key) || [];
        matching.push({
          submissionId: String(submission._id),
          userId: String(submission.userId),
        });
        sourceHashGroups.set(key, matching);
      }
    }
    const reportByUser = new Map();
    for (const submission of securitySubmissions) {
      const sessions = sessionsByUser.get(String(submission.userId)) || [];
      const executions = (submission.questionResults || [])
        .filter((result) => result.executionMode === "DESKTOP_LOCAL")
        .map((result) => {
          const transcript = result.executionTranscript;
          return {
            questionId: String(result.questionId),
            executionMode: result.executionMode,
            executionId: result.executionId,
            sourceHash: result.sourceHash,
            transcriptHash: result.transcriptHash,
            clientVersion: result.clientVersion,
            engineVersion: result.engineVersion,
            executionProtocolVersion: result.executionProtocolVersion,
            resultStatus: result.status,
            score: result.score,
            passed: result.passed,
            total: result.total,
            riskSignals: result.riskSignals,
            riskScore: result.riskScore,
            riskLevel: result.riskLevel,
            exactSourceMatches: (sourceHashGroups.get(
              `${result.questionId}:${result.sourceHash}`,
            ) || [])
              .filter((match) => match.userId !== String(submission.userId))
              .map((match) => ({
                submissionId: match.submissionId,
                candidateName:
                  participantNameByUser.get(match.userId) || "Unknown participant",
              })),
            timeline: transcript
              ? {
                  startTime: transcript.startTime,
                  endTime: transcript.endTime,
                  durationMs: transcript.durationMs,
                  testOutcomes: (transcript.results || []).map((outcome) => ({
                    testCase: outcome.testCase,
                    status: outcome.status,
                    executionTimeMs: outcome.executionTimeMs,
                    memoryUsedKb: outcome.memoryUsedKb,
                  })),
                }
              : null,
          };
        });
      const integrityRisk = calculateIntegrityRisk(
        sessions.flatMap((session) => session.events),
      );
      const executionRiskScore = Math.max(
        0,
        ...executions.map((execution) => execution.riskScore || 0),
      );
      const hasExactSourceMatch = executions.some(
        (execution) => execution.exactSourceMatches.length > 0,
      );
      const riskScore = Math.min(
        100,
        executionRiskScore +
          integrityRisk.riskScore +
          (hasExactSourceMatch ? 40 : 0),
      );
      reportByUser.set(String(submission.userId), {
        executions,
        integritySessions: sessions.map((session) => ({
          sessionId: session.sessionId,
          startedAt: session.startedAt,
          lastEventAt: session.lastEventAt,
          lastSequence: session.lastSequence,
          events: [...session.events].sort(
            (left, right) => left.sequence - right.sequence,
          ),
          ...calculateIntegrityRisk(session.events),
        })),
        riskScore,
        riskLevel:
          riskScore >= 60 ? "HIGH" : riskScore >= 25 ? "MEDIUM" : "LOW",
        evidenceOnly: true,
      });
    }
    for (const session of integritySessions) {
      const userId = String(session.userId);
      if (reportByUser.has(userId)) continue;
      const sessions = sessionsByUser.get(userId) || [];
      reportByUser.set(userId, {
        executions: [],
        integritySessions: sessions.map((item) => ({
          sessionId: item.sessionId,
          startedAt: item.startedAt,
          lastEventAt: item.lastEventAt,
          lastSequence: item.lastSequence,
          events: [...item.events].sort(
            (left, right) => left.sequence - right.sequence,
          ),
          ...calculateIntegrityRisk(item.events),
        })),
        ...calculateIntegrityRisk(
          sessions.flatMap((item) => item.events),
        ),
        evidenceOnly: true,
      });
    }
    return res.json({
      room: {
        roomCode: room.roomCode,
        title: room.title,
        status: room.computeCurrentStatus(),
        candidateAccess: room.candidateAccess || "OPEN",
        allowedEmails: room.allowedEmails || [],
      },
      participants: participants.map((participant) => ({
        ...participant,
        securityReport: reportByUser.get(String(participant.userId)) || null,
      })),
    });
  } catch (error) {
    console.error("Load room candidates error:", error.message);
    return res.status(500).json({ error: "Could not load room candidates." });
  }
}

export async function updateRoomAllowlist(req, res) {
  try {
    const room = await BattleRoom.findOne({
      roomCode: String(req.params.roomCode || "").toUpperCase(),
      isActive: true,
      isDeleted: false,
    }).select("+allowedEmails");
    if (!room) return res.status(404).json({ error: "Battle room not found." });
    if (String(room.createdBy) !== String(req.userId)) {
      return res.status(403).json({ error: "Only the room creator can manage candidate access." });
    }
    const candidateAccess = req.body?.candidateAccess;
    if (!["OPEN", "ALLOWLIST"].includes(candidateAccess)) {
      return res.status(400).json({ error: "candidateAccess must be OPEN or ALLOWLIST." });
    }
    let allowedEmails;
    try {
      allowedEmails = normalizeAllowedEmails(req.body?.allowedEmails);
    } catch (error) {
      return res.status(400).json({ error: error.message });
    }
    if (candidateAccess === "ALLOWLIST" && allowedEmails.length === 0) {
      return res.status(400).json({ error: "An allowlisted room must include at least one candidate email." });
    }
    room.candidateAccess = candidateAccess;
    room.allowedEmails = allowedEmails;
    await room.save();
    return res.json({
      candidateAccess: room.candidateAccess,
      allowedEmails: room.allowedEmails,
    });
  } catch (error) {
    console.error("Update room candidate access error:", error.message);
    return res.status(500).json({ error: "Could not update candidate access." });
  }
}

export async function getRoomByCode(req, res) {
  try {
    const { roomCode } = req.params;
    const userId = req.userId;

    const room = await BattleRoom.findOne({
      roomCode: roomCode.toUpperCase(),
      isActive: true,
      isDeleted: false,
    }).select("+allowedEmails");
    if (!room) {
      return res
        .status(404)
        .json({ error: "Battle room not found or has been deleted." });
    }

    const isCreator = room.createdBy.toString() === userId.toString();

    // Authoritative schedule check computed on the server. Never trust the
    // client clock or the mutable `status` field to gate room access.
    const windowState = getRoomWindowState(room);

    // The creator always retains access for review and reporting, regardless
    // of the schedule window.
    if (!isCreator && windowState.state !== ROOM_WINDOW_STATE.ACTIVE) {
      const userSubmission = await BattleRoomSubmission.findOne({
        roomId: room._id,
        userId,
      })
        .select("status totalScore submittedAt totalPassed totalFailed totalQuestions questionResults")
        .lean();

      return res.status(200).json({
        room: buildBlockedRoomPayload(room, windowState),
        isCreator: false,
        isParticipant: !!userSubmission,
        questionsVisible: false,
        timeRemaining: 0,
        userSubmission: userSubmission
          ? {
              status: userSubmission.status,
              totalScore:
                ["COMPLETED", "DISQUALIFIED"].includes(userSubmission.status)
                  ? userSubmission.totalScore
                  : null,
              submittedAt: userSubmission.submittedAt,
              totalPassed: userSubmission.totalPassed,
              totalFailed: userSubmission.totalFailed,
              totalQuestions: userSubmission.totalQuestions,
              questionResults: (userSubmission.questionResults || []).map(
                (result) => ({
                  questionId: result.questionId,
                  status: result.status,
                  verificationStatus: result.verificationStatus,
                  verificationError: sanitizeParticipantExecutionError(
                    result.status,
                    result.verificationError || result.error,
                  ),
                  score:
                    result.verificationStatus === "VERIFIED"
                      ? result.score
                      : null,
                  passed:
                    result.verificationStatus === "VERIFIED"
                      ? result.passed
                      : null,
                  failed:
                    result.verificationStatus === "VERIFIED"
                      ? result.failed
                      : null,
                  total: result.total,
                }),
              ),
            }
          : null,
      });
    }

    const userSubmission = await BattleRoomSubmission.findOne({
      roomId: room._id,
      userId,
    });
    const isParticipant = !!userSubmission;
    if (!isCreator && !isParticipant) {
      return res.status(403).json({
        error: "Join this Battle Room with its key before accessing the challenge.",
        code: "ROOM_JOIN_REQUIRED",
      });
    }
    if (windowState.state === ROOM_WINDOW_STATE.ACTIVE) {
      warmUpJudgeEngine();
    }

    const roomData = isCreator ? room.toCreatorJSON() : room.toPublicJSON();

    // Attach fresh starter code to each question
    if (roomData.questions) {
      roomData.questions = roomData.questions.map(
        attachFreshStartersToQuestion,
      );
    }

    return res.status(200).json({
      room: roomData,
      isCreator,
      isParticipant,
      questionsVisible: isCreator || windowState.state === ROOM_WINDOW_STATE.ACTIVE,
      roomKey: isCreator ? room.roomCode : undefined,
      userSubmission: userSubmission ? userSubmission.toPublicJSON() : null,
      timeRemaining: room.endTime
        ? Math.max(0, Math.floor((room.endTime - new Date()) / 1000))
        : null,
    });
  } catch (error) {
    console.error("Get battle room error:", error.message);
    return res.status(500).json({ error: "Failed to get battle room." });
  }
}

export async function getRoomJoinInfo(req, res) {
  const { roomCode } = req.params;
  if (typeof roomCode !== "string" || !/^[A-Z0-9]{6}$/i.test(roomCode)) {
    return res.status(400).json({ error: "A valid room key is required." });
  }
  try {
    const room = await BattleRoom.findOne({
      roomCode: roomCode.toUpperCase(),
      isActive: true,
      isDeleted: false,
    }).select("roomCode title teamCapacity proctoring status startTime endTime timezone");
    if (!room) {
      return res.status(404).json({ error: "Battle room not found." });
    }
    return res.status(200).json({
      room: {
        roomCode: room.roomCode,
        title: room.title,
        teamCapacity: room.teamCapacity || 1,
        proctoring: room.proctoring || {
          fullscreen: true,
          tabSwitch: true,
          windowBlur: true,
          copyPaste: true,
          devTools: true,
        },
        status: room.computeCurrentStatus(),
        startTime: room.startTime,
        endTime: room.endTime,
        timezone: room.timezone || "UTC",
      },
    });
  } catch (error) {
    console.error("Get Battle Room join info error:", error.message);
    return res.status(500).json({ error: "Could not load Battle Room join details." });
  }
}

export async function joinRoom(req, res) {
  try {
    const {
      roomCode,
      participantName: rawParticipantName,
      nickname: rawNickname,
      teamName: rawTeamName,
      memberNames: rawMemberNames,
      teammateNames: rawTeammateNames = [],
    } = req.body;
    const userId = req.userId;
    const name = req.user?.name;
    const organization = getOrganizationProfileName(req.user) || "Unspecified";
    const email = req.user?.email;

    if (typeof roomCode !== "string" || !/^[A-Z0-9]{6}$/i.test(roomCode.trim())) {
      return res
        .status(400)
        .json({ error: "Room key must be a 6-character code." });
    }
    const normalizedRoomCode = roomCode.trim().toUpperCase();

    const rawDisplayName =
      typeof rawParticipantName === "string" ? rawParticipantName : rawNickname;
    const validNameList = (names, maximum) =>
      Array.isArray(names) &&
      names.length <= maximum &&
      names.every(
        (memberName) =>
          typeof memberName === "string" &&
          memberName.replace(/[\u0000-\u001f\u007f]/g, "").trim().length > 0 &&
          memberName.replace(/[\u0000-\u001f\u007f]/g, "").trim().length <= 60,
      );
    if (
      !validNameList(rawTeammateNames, 4) ||
      (rawMemberNames !== undefined && !validNameList(rawMemberNames, 5))
    ) {
      return res.status(400).json({
        error: "Provide valid team member names (up to 60 characters each).",
      });
    }
    if (
      !userId ||
      req.tokenPayload?.guest === true ||
      !req.user?.isVerified ||
      !String(name || "").trim()
    ) {
      return res.status(401).json({ error: "An authenticated account is required." });
    }
    const normalizedEmail = String(email || "").trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail)) {
      return res.status(400).json({ error: "A valid email address is required." });
    }

    const room = await BattleRoom.findOne({
      roomCode: normalizedRoomCode,
      isActive: true,
      isDeleted: false,
    }).select("+allowedEmails");
    if (!room) {
      return res
        .status(404)
        .json({ error: "Battle room not found. Check the key and try again." });
    }
    const teamName =
      typeof rawTeamName === "string"
        ? rawTeamName.replace(/[\u0000-\u001f\u007f]/g, "").trim()
        : "";
    const isTeamRoom = (room.teamCapacity || 1) > 1;
    const displayName =
      typeof rawDisplayName === "string"
        ? rawDisplayName.replace(/[\u0000-\u001f\u007f]/g, "").trim()
        : "";
    const teammateNames = isTeamRoom
      ? (rawMemberNames === undefined
          ? [displayName, ...rawTeammateNames]
          : rawMemberNames
        ).map((memberName) =>
          memberName.replace(/[\u0000-\u001f\u007f]/g, "").trim(),
        )
      : [];
    if (
      teamName.length > 60 ||
      (isTeamRoom &&
        (!teamName ||
          teammateNames.length < 1 ||
          teammateNames.length > room.teamCapacity ||
          teammateNames.some(
            (memberName) => !memberName || memberName.length > 60,
          ))) ||
      (!isTeamRoom && (!displayName || displayName.length > 60))
    ) {
      return res.status(400).json({
        error: isTeamRoom
          ? "Enter a team name and a valid name for every team member."
          : "Your name must contain 1 to 60 characters.",
      });
    }

    // Authoritative schedule gate: a participant may only join inside the
    // scheduled window, independent of the mutable `status` field.
    const joinWindow = getRoomWindowState(room);
    if (
      joinWindow.state === ROOM_WINDOW_STATE.ENDED ||
      joinWindow.state === ROOM_WINDOW_STATE.CLOSED
    ) {
      return res.status(400).json({
        error: "This battle has already ended.",
        windowState: joinWindow.state,
      });
    }
    if (joinWindow.state !== ROOM_WINDOW_STATE.ACTIVE) {
      return res.status(400).json({
        error: "This challenge has not started yet.",
        windowState: joinWindow.state,
        msUntilStart: Math.max(0, joinWindow.msUntilStart || 0),
        startTime: room.startTime,
        timezone: room.timezone || "UTC",
      });
    }

    const existingSubmission = await BattleRoomSubmission.findOne({
      roomId: room._id,
      userId,
    });
    if (
      existingSubmission &&
      (existingSubmission.status === "COMPLETED" ||
        existingSubmission.status === "DISQUALIFIED")
    ) {
      return res.status(400).json({
        error:
          "You have already completed or been disqualified from this battle and cannot re-enter.",
      });
    }

    if (!existingSubmission) {
      const reservedRoom = await BattleRoom.findOneAndUpdate(
        {
          _id: room._id,
          isActive: true,
          isDeleted: false,
          participants: { $ne: normalizedEmail },
          $expr: {
            $lt: [
              { $ifNull: ["$participantCount", 0] },
              { $ifNull: ["$maxParticipants", 100] },
            ],
          },
        },
        {
          $addToSet: { participants: normalizedEmail },
          $inc: { participantCount: 1 },
        },
        { new: true },
      );
      if (!reservedRoom) {
        const emailAlreadyJoined = await BattleRoom.exists({
          _id: room._id,
          participants: normalizedEmail,
        });
        return res.status(400).json({
          error: emailAlreadyJoined
            ? "This email address has already joined the room."
            : "Battle room is full.",
        });
      }

      const submission = new BattleRoomSubmission({
        roomId: room._id,
        userId,
        participantEmail: normalizedEmail,
        participantName: isTeamRoom ? teamName : displayName,
        participantOrganization: organization,
        teamName,
        teammateNames,
        questionResults: room.questions.map((q) => ({
          questionId: q._id,
          questionTitle: q.title,
          status: "PENDING",
          score: 0,
          passed: 0,
          failed: 0,
          total: getRoomQuestionTestCases(q).length,
        })),
        totalQuestions: room.questions.length,
        status: "PENDING",
        startTime: new Date(),
      });

      try {
        await submission.save();
      } catch (error) {
        await BattleRoom.updateOne(
          { _id: room._id, participants: normalizedEmail },
          {
            $pull: { participants: normalizedEmail },
            $inc: { participantCount: -1 },
          },
        );
        throw error;
      }
    } else if (existingSubmission && existingSubmission.status === "PENDING") {
      await BattleRoomSubmission.updateOne(
        { _id: existingSubmission._id, status: "PENDING" },
        {
          $set: {
            participantName: isTeamRoom ? teamName : displayName,
            teammateNames,
            teamName,
          },
        },
      );
    }
    warmUpJudgeEngine();

    return res.status(200).json({
      message: "Successfully joined the battle room!",
      room: room.toPublicJSON(),
      timeRemaining: room.endTime
        ? Math.max(0, Math.floor((room.endTime - new Date()) / 1000))
        : null,
    });
  } catch (error) {
    console.error("Join battle room error:", error.message);
    return res.status(500).json({ error: "Failed to join battle room." });
  }
}

export async function prepareDesktopSubmission(req, res) {
  try {
    const {
      questionId,
      codeHash,
      executionId,
      clientVersion,
      engineVersion,
      executionProtocolVersion,
    } = req.body || {};
    const { roomCode } = req.params;
    const userId = req.userId;
    if (
      typeof roomCode !== "string" ||
      !/^[A-Z0-9]{6}$/i.test(roomCode) ||
      typeof questionId !== "string" ||
      !/^[a-f\d]{24}$/i.test(questionId)
    ) {
      return res.status(400).json({ error: "A valid room code and question ID are required." });
    }
    if (
      typeof codeHash !== "string" ||
      !/^[a-f\d]{64}$/i.test(codeHash)
    ) {
      return res.status(400).json({ error: "A valid source-code digest is required." });
    }
    if (
      typeof executionId !== "string" ||
      !/^[a-f\d-]{36}$/i.test(executionId) ||
      typeof clientVersion !== "string" ||
      clientVersion !== DESKTOP_CLIENT_VERSION ||
      typeof engineVersion !== "string" ||
      engineVersion !== DESKTOP_ENGINE_VERSION ||
      executionProtocolVersion !== LOCAL_EXECUTION_PROTOCOL_VERSION
    ) {
      return res.status(400).json({
        error: "This COGNICLASH Desktop or execution protocol version is not supported.",
        code: "DESKTOP_VERSION_UNSUPPORTED",
      });
    }

    const room = await BattleRoom.findOne({
      roomCode: roomCode.toUpperCase(),
      isActive: true,
      isDeleted: false,
    }).lean();
    if (!room) {
      return res.status(404).json({ error: "Battle room not found." });
    }
    const submission = await BattleRoomSubmission.findOne(
      { roomId: room._id, userId },
      { status: 1, questionResults: 1 },
    ).lean();
    if (!submission) {
      return res.status(403).json({ error: "You have not joined this battle." });
    }
    if (submission.status === "DISQUALIFIED") {
      return res.status(403).json({ error: "You have been disqualified." });
    }

    const question = room.questions.find(
      (candidate) => candidate._id.toString() === String(questionId),
    );
    if (!question) {
      return res.status(404).json({ error: "Question not found in this room." });
    }
    if (
      !submission.questionResults.some(
        (result) => result.questionId.toString() === String(questionId),
      )
    ) {
      return res.status(403).json({ error: "Question is not assigned to your submission." });
    }

    const requestedCodeHash = codeHash.toLowerCase();
    const hasPersistedMatchingResult = submission.questionResults.some(
      (result) =>
        result.questionId.toString() === String(questionId) &&
        !["PENDING", "PROCESSING"].includes(result.status) &&
        createHash("sha256").update(result.code || "", "utf8").digest("hex") ===
          requestedCodeHash,
    );
    if (submission.status === "COMPLETED" && !hasPersistedMatchingResult) {
      return res.status(409).json({
        error: "This battle is complete and has no saved result for this source.",
      });
    }
    if (!isCodeExecutionAllowed(room) && !hasPersistedMatchingResult) {
      const windowState = getRoomWindowState(room);
      return res.status(403).json({
        error:
          windowState.state === ROOM_WINDOW_STATE.NOT_STARTED
            ? "Challenge has not started yet."
            : "Time is up! The battle has ended.",
        windowState: windowState.state,
        serverTime: windowState.now.toISOString(),
      });
    }

    const { challengeVersion, testSetVersion, testCases } =
      getQuestionExecutionVersions(question);
    if (testCases.length === 0 || testCases.length > 50) {
      return res.status(400).json({
        error: "Execution requires at least one and no more than 50 test cases.",
      });
    }
    let caseDataCharacters = 0;
    for (const testCase of testCases) {
      if (
        typeof testCase.input !== "string" ||
        testCase.input.length > 5_000 ||
        typeof testCase.expectedOutput !== "string" ||
        testCase.expectedOutput.length > 100_000
      ) {
        return res.status(422).json({
          error: "A configured test case exceeds the supported execution limits.",
        });
      }
      caseDataCharacters += testCase.input.length + testCase.expectedOutput.length;
    }
    if (caseDataCharacters > 1_000_000) {
      return res.status(422).json({
        error: "The configured test data exceeds the supported execution size.",
      });
    }

    const nonceResource =
      `${room._id}:${submission._id}:${questionId}:${codeHash.toLowerCase()}:${executionId}:${challengeVersion}:${testSetVersion}:${clientVersion}:${engineVersion}`;
    const now = new Date();
    const matchingQuestionResult = submission.questionResults.find(
      (result) =>
        String(result.questionId) === String(questionId) &&
        createHash("sha256").update(result.code || "", "utf8").digest("hex") ===
          requestedCodeHash,
    );
    const reusableGrantStates = ["PROCESSING", "RETRYABLE"];
    if (matchingQuestionResult?.verificationStatus !== "ERROR") {
      reusableGrantStates.push("COMPLETED");
    }
    const existingGrant = await Nonce.findOne({
      userId,
      action: "SUBMIT",
      resourceId: nonceResource,
      recoveryExpiresAt: { $gt: now },
      $or: [
        {
          state: "AVAILABLE",
          authorizationExpiresAt: { $gt: now },
        },
        {
          state: { $in: reusableGrantStates },
        },
      ],
    }).lean();
    const nonce =
      existingGrant?.nonce ||
      (await Nonce.generate(
        userId,
        "SUBMIT",
        nonceResource,
        5 * 60 * 1000,
      ));
    const grant = await Nonce.findOne({ userId, nonce }).lean();
    return res.status(200).json({
      nonce,
      executionId,
      assessmentId: String(room._id),
      submissionId: String(submission._id),
      challengeId: String(question._id),
      challengeVersion,
      testSetVersion,
      clientVersion,
      engineVersion,
      executionProtocolVersion: LOCAL_EXECUTION_PROTOCOL_VERSION,
      testCount: testCases.length,
      expiresAt: grant?.authorizationExpiresAt || null,
    });
  } catch (error) {
    console.error("Prepare desktop submission error:", error.message);
    return res.status(500).json({ error: "Unable to authorize this submission." });
  }
}

/**
 * STATELESS RUN
 * POST /api/battle-rooms/:roomCode/run
 * - Persists only the participant's per-question run-attempt counter.
 * - Fetches the question's test cases, calls the engine, returns results.
 * - Does not persist source code or execution output.
 */
export async function runQuestionSolution(req, res) {
  // Server-side execution is removed. Participants run code in their local
  // engine (desktop) and only send the finished result on submit.
  return res.status(410).json({
    error:
      "Server-side code execution has been removed. Run code in the local application and send the local result when submitting.",
    code: "SERVER_EXECUTION_DISABLED",
  });
}

/**
 * LEGACY BODY (kept for reference).
 * @deprecated Server-side execution is no longer used.
 */
async function runQuestionSolutionLegacy(req, res) {
  try {
    const { roomCode } = req.params;
    const { questionId, code, language } = req.body;
    const userId = req.userId;

    if (
      typeof roomCode !== "string" ||
      !/^[A-Z0-9]{6}$/i.test(roomCode) ||
      typeof questionId !== "string" ||
      !/^[a-f\d]{24}$/i.test(questionId) ||
      typeof code !== "string" ||
      !code.trim() ||
      code.length > 50_000
    ) {
      return res
        .status(400)
        .json({ error: "A valid room code, question ID, and Java source (up to 50000 characters) are required." });
    }

    const room = await BattleRoom.findOne(
      { roomCode: roomCode.toUpperCase(), isActive: true, isDeleted: false },
      {
        roomCode: 1,
        createdBy: 1,
        status: 1,
        isDeleted: 1,
        startTime: 1,
        endTime: 1,
        questions: 1,
      },
    ).lean();
    if (!room) {
      return res.status(404).json({ error: "Battle room not found." });
    }

    const isCreator = room.createdBy?.toString() === userId?.toString();
    if (
      !isCreator &&
      !(await BattleRoomSubmission.exists({ roomId: room._id, userId }))
    ) {
      return res.status(403).json({
        error:
          "Join this Battle Room with its key before running code.",
        code: "ROOM_JOIN_REQUIRED",
      });
    }

    // Server-authoritative window check. Blocks runs before the start time and
    // after the end time even if the client clock or payload is manipulated.
    if (!isCodeExecutionAllowed(room)) {
      const win = getRoomWindowState(room);
      return res.status(403).json({
        error:
          win.state === ROOM_WINDOW_STATE.NOT_STARTED
            ? "Challenge has not started yet."
            : "Time is up! The battle has ended.",
        windowState: win.state,
        serverTime: win.now.toISOString(),
        msUntilStart: Math.max(0, win.msUntilStart || 0),
      });
    }

    const lang = String(language || "java").toLowerCase();
    if (!isValidLanguage(lang)) {
      return res.status(400).json({
        error: "Only Java is supported in battle rooms.",
      });
    }

    const question = room.questions.find(
      (q) => q._id.toString() === questionId,
    );
    if (!question) {
      return res
        .status(404)
        .json({ error: "Question not found in this room." });
    }

    const allTestCases = getRoomQuestionTestCases(question)
      .filter((tc) => tc.input !== undefined && tc.input !== null);
    // Run preview only shows visible test cases. Hidden cases are still used
    // for official grading on submit.
    const testCases = allTestCases
      .filter((tc) => !tc.isHidden)
      .map((tc) => ({
        ...(tc._id ? { _id: tc._id } : {}),
        input: tc.input,
        expectedOutput: tc.expectedOutput ?? "",
        description: tc.description || "",
      }));

    if (testCases.length === 0) {
      return res
        .status(400)
        .json({ error: "No test cases are available for this question." });
    }

    const attemptUpdate = await BattleRoomSubmission.updateOne(
      {
        roomId: room._id,
        userId,
        status: { $nin: ["DISQUALIFIED", "COMPLETED"] },
        "questionResults.questionId": question._id,
      },
      { $inc: { "questionResults.$.runAttempts": 1 } },
    );
    if (!attemptUpdate.matchedCount && !isCreator) {
      return res.status(403).json({ error: "Your battle submission is no longer active." });
    }

    let executionResult;
    if (question.signature && question.signature.name) {
      executionResult = await executeComposedQuestion(
        question,
        code,
        lang,
        testCases,
      );
    } else {
      executionResult = await executionService.execute(
        code,
        testCases,
        lang,
        {
          timeLimit: 5000,
          memoryLimit: 131072,
        },
      );
    }

    if (!isCodeExecutionAllowed(room)) {
      const win = getRoomWindowState(room);
      return res.status(403).json({
        error: "The scheduled battle window ended while your code was running.",
        windowState: win.state,
        serverTime: win.now.toISOString(),
      });
    }

    const runResults = (executionResult.results || []).map((r, index) => ({
      ...(r.testCaseId ? { testCaseId: r.testCaseId } : {}),
      testCase: r.testCase ?? index + 1,
      input: r.input ?? testCases[index]?.input ?? "",
      status: r.status,
      executionTime: r.executionTime ?? 0,
      memoryUsed: r.memoryUsed ?? 0,
      output: r.output ?? "",
      expectedOutput: r.expectedOutput ?? "",
      error: r.error ?? "",
    }));
    const firstFailedIndex = runResults.findIndex(
      (result) => result.status !== "PASSED" && result.status !== "ACCEPTED",
    );
    const participantResults = firstFailedIndex === -1
      ? runResults
      : runResults.slice(0, firstFailedIndex + 1);
    const firstFailure = firstFailedIndex === -1
      ? null
      : runResults[firstFailedIndex];
    const passed = participantResults.length
      ? participantResults.filter(
      (r) => r.status === "PASSED" || r.status === "ACCEPTED",
        ).length
      : Math.min(testCases.length, executionResult.passed || 0);
    const failed = firstFailure
      ? 1
      : Math.min(1, executionResult.failed || 0);

    return res.status(200).json({
      status: executionResult.status,
      passed,
      failed,
      total: executionResult.total || testCases.length,
      output: firstFailure
        ? firstFailure.output ?? ""
        : executionResult.output ?? "",
      error: firstFailure
        ? firstFailure.error ?? ""
        : runResults.length
          ? ""
          : executionResult.error ?? "",
      executionTime: executionResult.executionTime ?? 0,
      memoryUsed: executionResult.memoryUsed ?? 0,
      results: participantResults,
    });
  } catch (error) {
    const message =
      error?.message ||
      "Secure Code Engine is currently unavailable. Please try again in a few moments.";
    console.error("Run question solution error:", message);
    return res.status(502).json({ error: message });
  }
}

export async function recordQuestionRunAttempt(req, res) {
  const { roomCode } = req.params;
  const { questionId } = req.body || {};
  if (
    typeof roomCode !== "string" ||
    !/^[A-Z0-9]{6}$/i.test(roomCode) ||
    typeof questionId !== "string" ||
    !/^[a-f\d]{24}$/i.test(questionId)
  ) {
    return res.status(400).json({ error: "A valid room code and question ID are required." });
  }
  try {
    const room = await BattleRoom.findOne({
      roomCode: roomCode.toUpperCase(),
      isActive: true,
      isDeleted: false,
    }).select("_id createdBy questions startTime endTime status");
    if (!room) return res.status(404).json({ error: "Battle room not found." });
    const questionExists = room.questions.some(
      (question) => String(question._id) === questionId,
    );
    if (!questionExists) {
      return res.status(404).json({ error: "Question not found in this room." });
    }
    const isCreator = String(room.createdBy) === String(req.userId);
    if (!isCodeExecutionAllowed(room)) {
      const windowState = getRoomWindowState(room);
      return res.status(403).json(buildBlockedRoomPayload(room, windowState));
    }
    const updated = await BattleRoomSubmission.updateOne(
      {
        roomId: room._id,
        userId: req.userId,
        status: { $nin: ["DISQUALIFIED", "COMPLETED"] },
        "questionResults.questionId": questionId,
      },
      { $inc: { "questionResults.$.runAttempts": 1 } },
    );
    if (!updated.matchedCount && !isCreator) {
      return res.status(403).json({ error: "You have not joined this active battle." });
    }
    return res.status(200).json({ counted: Boolean(updated.matchedCount) });
  } catch (error) {
    console.error("Record Battle Room run attempt error:", error.message);
    return res.status(500).json({ error: "Could not record this run attempt." });
  }
}

/**
 * LIGHTWEIGHT SUBMIT
 * POST /api/battle-rooms/:roomCode/submit
 *
 * DEPRECATED: server-side execution/verification has been removed. New
 * submissions must use POST /:roomCode/submit-local with an encrypted local
 * result envelope. This handler now rejects new work; already-verified legacy
 * results stay readable through the room APIs.
 */
export async function submitQuestionSolution(req, res) {
  return res.status(410).json({
    error:
      "Server-side verification has been removed. Submit the locally executed result using the local submit endpoint.",
    code: "SERVER_EXECUTION_DISABLED",
  });
}

/**
 * LEGACY BODY (kept for reference).
 * @deprecated Server-side verification is no longer used.
 */
async function submitQuestionSolutionLegacy(req, res) {
  let nonceClaim = null;
  try {
    const { roomCode } = req.params;
    if (
      !req.body ||
      typeof req.body !== "object" ||
      Array.isArray(req.body)
    ) {
      return res.status(400).json({ error: "A valid submission request is required." });
    }
    if (Object.hasOwn(req.body, "localExecution")) {
      return res.status(400).json({
        error: "Client-reported execution results are not accepted.",
      });
    }
    const {
      questionId,
      code,
      language,
      desktopNonce,
    } = req.body || {};
    const userId = req.userId;

    if (
      typeof roomCode !== "string" ||
      !/^[A-Z0-9]{6}$/i.test(roomCode) ||
      typeof questionId !== "string" ||
      !/^[a-f\d]{24}$/i.test(questionId) ||
      typeof code !== "string" ||
      !code.trim() ||
      code.length > 50_000
    ) {
      return res
        .status(400)
        .json({ error: "A valid room code, question ID, and Java source (up to 50000 characters) are required." });
    }

    const room = await BattleRoom.findOne(
      { roomCode: roomCode.toUpperCase(), isActive: true, isDeleted: false },
      {
        roomCode: 1,
        status: 1,
        isDeleted: 1,
        startTime: 1,
        endTime: 1,
        questions: 1,
      },
    ).lean();
    if (!room) {
      return res.status(404).json({ error: "Battle room not found." });
    }

    const lang = String(language || "java").toLowerCase();
    if (!isValidLanguage(lang)) {
      return res.status(400).json({
        error: "Only Java is supported in battle rooms.",
      });
    }

    // Read-only snapshot of the submission for validation + position lookup.
    const submission = await BattleRoomSubmission.findOne(
      { roomId: room._id, userId },
      {
        status: 1,
        totalScore: 1,
        totalPassed: 1,
        totalFailed: 1,
        totalQuestions: 1,
        startTime: 1,
        questionResults: 1,
        codingBehavior: 1,
      },
    ).lean();
    if (!submission) {
      return res
        .status(400)
        .json({ error: "You haven't joined this battle yet." });
    }
    if (submission.status === "DISQUALIFIED") {
      return res
        .status(400)
        .json({ error: "You have been disqualified. Your score is 0." });
    }

    const question = room.questions.find(
      (q) => q._id.toString() === questionId,
    );
    if (!question) {
      return res
        .status(404)
        .json({ error: "Question not found in this room." });
    }

    const qrIndex = submission.questionResults.findIndex(
      (qr) => qr.questionId.toString() === questionId,
    );
    if (qrIndex === -1) {
      return res
        .status(400)
        .json({ error: "Question not found in your submission." });
    }

    const existingQuestionResult = submission.questionResults[qrIndex];
    if (
      desktopNonce === undefined &&
      existingQuestionResult.code === code &&
      (["PENDING_VERIFICATION", "VERIFYING", "VERIFIED"].includes(
        existingQuestionResult.verificationStatus,
      ) ||
        (!existingQuestionResult.verificationStatus &&
          !["PENDING", "PROCESSING", "ERROR"].includes(
            existingQuestionResult.status,
          )))
    ) {
      return res.status(200).json(
        buildParticipantSubmissionResponse(
          existingQuestionResult,
          submission,
          getRoomQuestionTestCases(question).length,
        ),
      );
    }
    if (submission.status === "COMPLETED" && desktopNonce === undefined) {
      return res.status(400).json({
        error:
          "You have already completed this battle and cannot attempt again.",
      });
    }

    const timeToSolve = Math.floor((new Date() - submission.startTime) / 1000);

    const testCases = getRoomQuestionTestCases(question).map((tc) => ({
      ...(tc._id ? { _id: tc._id } : {}),
      input: tc.input,
      expectedOutput: tc.expectedOutput ?? "",
    }));
    if (
      testCases.length === 0 ||
      testCases.length > 50 ||
      testCases.some(
        (testCase) =>
          typeof testCase.input !== "string" ||
          testCase.input.length > 5_000 ||
          typeof testCase.expectedOutput !== "string" ||
          testCase.expectedOutput.length > 100_000,
      )
    ) {
      return res.status(422).json({
        error: "The configured test cases exceed the supported execution limits.",
      });
    }

    const nonceResource = desktopNonce === undefined
      ? null
      : `${room._id}:${submission._id}:${questionId}:${createHash("sha256")
          .update(code, "utf8")
          .digest("hex")}`;

    if (desktopNonce !== undefined) {
      if (typeof desktopNonce !== "string" || !/^[a-f\d]{64}$/i.test(desktopNonce)) {
        return res.status(400).json({ error: "A valid desktop execution authorization is required." });
      }
      nonceClaim = await Nonce.claimDesktopSubmission(
        userId,
        desktopNonce,
        nonceResource,
      );
      if (!nonceClaim.nonce) {
        return res.status(409).json({
          error: "The desktop execution authorization is invalid, expired, or already used.",
        });
      }
      if (
        !nonceClaim.claimed &&
        nonceClaim.nonce.state === "PROCESSING"
      ) {
        if (
          existingQuestionResult.code === code &&
          ["PENDING_VERIFICATION", "VERIFYING", "VERIFIED"].includes(
            existingQuestionResult.verificationStatus,
          )
        ) {
          return res.status(202).json(
            buildParticipantSubmissionResponse(
              existingQuestionResult,
              submission,
              testCases.length,
            ),
          );
        }
        return res.status(409).json({
          error: "This submission is still being verified. Refresh shortly to retrieve its status.",
          code: "SUBMISSION_IN_PROGRESS",
          retryable: true,
        });
      }
      if (
        !nonceClaim.claimed &&
        nonceClaim.nonce.state !== "COMPLETED"
      ) {
        return res.status(409).json({
          error: "The desktop execution authorization is invalid or expired.",
        });
      }

      const currentSubmission = await BattleRoomSubmission.findOne(
        { _id: submission._id, roomId: room._id, userId },
        {
          status: 1,
          totalScore: 1,
          totalPassed: 1,
          totalFailed: 1,
          questionResults: 1,
        },
      )
        .select("+questionResults.executionGrantNonce")
        .lean();
      const persistedCandidateResult = currentSubmission?.questionResults?.find(
        (result) =>
          result.questionId.toString() === questionId &&
          result.code === code &&
          (["PENDING_VERIFICATION", "VERIFYING", "VERIFIED"].includes(
            result.verificationStatus,
          ) ||
            (!result.verificationStatus &&
              !["PENDING", "PROCESSING", "ERROR"].includes(result.status))),
      );
      const persistedQuestionResult =
        persistedCandidateResult &&
        (persistedCandidateResult.executionGrantNonce === desktopNonce ||
          nonceClaim.claimed)
          ? persistedCandidateResult
          : null;
      if (persistedQuestionResult) {
        if (nonceClaim.claimed) {
          const completedNonce = await Nonce.completeDesktopSubmission(
            nonceClaim.nonce._id,
            nonceClaim.claimId,
          );
          if (!completedNonce) {
            throw new Error(
              "The submission result was saved but grant finalization failed.",
            );
          }
          nonceClaim = null;
        }
        return res
          .status(200)
          .json(
            buildParticipantSubmissionResponse(
              persistedQuestionResult,
              currentSubmission,
              testCases.length,
            ),
          );
      }
      if (!nonceClaim.claimed) {
        return res.status(409).json({
          error: "The completed authorization has no matching saved result.",
        });
      }
    }

    if (submission.status === "COMPLETED") {
      if (nonceClaim?.claimed) {
        await Nonce.releaseDesktopSubmission(
          nonceClaim.nonce._id,
          nonceClaim.claimId,
        );
        nonceClaim = null;
      }
      return res.status(409).json({
        error: "This battle is complete and has no saved result for this source.",
      });
    }

    if (!isCodeExecutionAllowed(room)) {
      if (nonceClaim?.claimed) {
        await Nonce.releaseDesktopSubmission(
          nonceClaim.nonce._id,
          nonceClaim.claimId,
        );
        nonceClaim = null;
      }
      const win = getRoomWindowState(room);
      return res.status(403).json({
        error:
          win.state === ROOM_WINDOW_STATE.NOT_STARTED
            ? "Challenge has not started yet."
            : "Time is up! The battle has ended.",
        windowState: win.state,
        serverTime: win.now.toISOString(),
        msUntilStart: Math.max(0, win.msUntilStart || 0),
      });
    }

    const totalCount = testCases.length;
    const previousQuestionResult = submission.questionResults[qrIndex];
    const submittedAt = new Date();
    const qr = {
      questionId: question._id,
      questionTitle: question.title,
      revision: (previousQuestionResult.revision || 0) + 1,
      runAttempts: previousQuestionResult.runAttempts || 0,
      submitAttempts: (previousQuestionResult.submitAttempts || 0) + 1,
      ...(desktopNonce ? { executionGrantNonce: desktopNonce } : {}),
      code,
      language: lang,
      status: "PROCESSING",
      verificationStatus: "PENDING_VERIFICATION",
      verificationSubmittedAt: submittedAt,
      verificationStartedAt: null,
      verificationCompletedAt: null,
      verificationLeaseExpiresAt: null,
      verificationLeaseId: null,
      verificationAttempts: 0,
      verificationError: "",
      verificationTestCases: testCases.map((testCase, index) => ({
        testCaseId: testCase._id ? String(testCase._id) : "",
        input: testCase.input,
        expectedOutput: testCase.expectedOutput,
      })),
      verificationSignature: question.signature || null,
      verificationPoints: Number(question.points) || 0,
      score: 0,
      passed: 0,
      failed: 0,
      total: totalCount,
      executionTime: 0,
      memoryUsed: 0,
      timeToSolve,
      output: "",
      error: "",
      results: [],
    };

    const lines = code.split("\n").length;
    const update = {
      $set: {
        [`questionResults.${qrIndex}`]: qr,
        status: "PROCESSING",
      },
      $inc: {
        totalScore: -(previousQuestionResult.score || 0),
        totalPassed: -(previousQuestionResult.passed || 0),
        totalFailed: -(previousQuestionResult.failed || 0),
        "codingBehavior.totalLinesWritten": lines,
        "codingBehavior.totalEdits": 1,
      },
    };

    const result = await BattleRoomSubmission.updateOne(
      {
        _id: submission._id,
        status: { $in: ["PENDING", "PROCESSING"] },
        [`questionResults.${qrIndex}.status`]: previousQuestionResult.status,
        [`questionResults.${qrIndex}.verificationStatus`]:
          previousQuestionResult.verificationStatus ?? null,
        [`questionResults.${qrIndex}.revision`]: previousQuestionResult.revision || 0,
        [`questionResults.${qrIndex}.score`]: previousQuestionResult.score || 0,
        [`questionResults.${qrIndex}.passed`]: previousQuestionResult.passed || 0,
        [`questionResults.${qrIndex}.failed`]: previousQuestionResult.failed || 0,
        [`questionResults.${qrIndex}.code`]: previousQuestionResult.code || "",
      },
      update,
    );

    if (result.matchedCount === 0) {
      const current = await BattleRoomSubmission.findById(submission._id).lean();
      if (nonceClaim?.claimed) {
        await Nonce.releaseDesktopSubmission(
          nonceClaim.nonce._id,
          nonceClaim.claimId,
        );
        nonceClaim = null;
      }
      const currentQuestionResult = current?.questionResults?.find(
        (result) => result.questionId.toString() === questionId,
      );
      if (
        currentQuestionResult?.code === code &&
        ["PENDING_VERIFICATION", "VERIFYING"].includes(
          currentQuestionResult.verificationStatus,
        )
      ) {
        return res.status(202).json(
          buildParticipantSubmissionResponse(
            currentQuestionResult,
            current,
            testCases.length,
          ),
        );
      }
      return res.status(409).json({
        error:
          current && current.status === "DISQUALIFIED"
            ? "You have been disqualified. Your score is 0."
            : "Your submission was modified concurrently. Refresh to see your current status.",
        status: current?.status || "CONFLICT",
        totalScore: current?.totalScore || 0,
      });
    }

    if (nonceClaim?.claimed) {
      const completedNonce = await Nonce.completeDesktopSubmission(
        nonceClaim.nonce._id,
        nonceClaim.claimId,
      );
      if (!completedNonce) {
        throw new Error("The submission result was saved but grant finalization failed.");
      }
      nonceClaim = null;
    }

    const currentSubmission = await BattleRoomSubmission.findById(
      submission._id,
    ).lean();
    if (!currentSubmission) {
      return res.status(404).json({ error: "Submission no longer exists." });
    }
    logBattleRoomSubmissionEvent("submission_received", {
      submissionId: String(submission._id),
      questionId,
      userId: String(userId),
      requestId: req.requestId || "",
    });
    wakeBattleRoomVerificationWorker();
    return res.status(202).json(
      buildParticipantSubmissionResponse(
        qr,
        currentSubmission,
        testCases.length,
      ),
    );
  } catch (error) {
    if (nonceClaim?.claimed && nonceClaim.nonce) {
      try {
        await Nonce.releaseDesktopSubmission(
          nonceClaim.nonce._id,
          nonceClaim.claimId,
        );
      } catch (releaseError) {
        console.error(
          "Failed to release a retryable desktop submission grant:",
          releaseError.message,
        );
      }
    }
    console.error("Submit question solution error:", error?.message || error);
    if (!req.body?.desktopNonce) {
      return res.status(502).json({
        error:
          error?.message ||
          "Secure Code Engine is currently unavailable. Please try again in a few moments.",
      });
    }
    return res.status(503).json({
      error: "Authoritative judging is temporarily unavailable. Please retry this submission.",
      code: "SUBMISSION_RETRYABLE",
      retryable: true,
    });
  }
}

/**
 * ATOMIC DISQUALIFY
 * POST /api/battle-rooms/:roomCode/disqualify
 * - Uses updateOne with $set (no .save(), no version check).
 * - Idempotent: re-disqualifying an already disqual/completed submission is a no-op.
 * - Merges cleanly with a concurrently running submit (submit's filter will not
 *   overwrite a DISQUALIFIED status).
 */
export async function disqualifyRoomSubmission(req, res) {
  try {
    const { roomCode } = req.params;
    const { reason } = req.body;
    const userId = req.userId;

    const room = await BattleRoom.findOne(
      { roomCode: roomCode.toUpperCase(), isActive: true, isDeleted: false },
      { roomCode: 1, status: 1, questions: 1 },
    ).lean();
    if (!room) {
      return res.status(404).json({ error: "Battle room not found." });
    }

    if (room.status !== "ACTIVE") {
      return res.status(400).json({ error: "Battle is not active." });
    }

    // Ensure a submission exists for the user (idempotent join-like upsert).
    let submission = await BattleRoomSubmission.findOne({
      roomId: room._id,
      userId,
    }).lean();
    if (!submission) {
      const created = new BattleRoomSubmission({
        roomId: room._id,
        userId,
        questionResults: room.questions.map((q) => ({
          questionId: q._id,
          questionTitle: q.title,
          status: "PENDING",
          score: 0,
          passed: 0,
          failed: 0,
          total: getRoomQuestionTestCases(q).length,
        })),
        totalQuestions: room.questions.length,
        status: "PENDING",
        startTime: new Date(),
      });
      await created.save();
      submission = created.toObject();
      await BattleRoom.updateOne(
        { _id: room._id },
        { $inc: { participantCount: 1 } },
      );
    }

    if (
      submission.status === "DISQUALIFIED" ||
      submission.status === "COMPLETED"
    ) {
      return res.status(200).json({
        message: "Submission already finalized.",
        status: submission.status,
        totalScore: submission.totalScore || 0,
      });
    }

    // Recompute questionResults for the atomic update (PENDING -> REJECTED, score 0).
    const questionResults = (submission.questionResults || []).map((qr) => ({
      ...qr,
      status: qr.status === "PENDING" ? "REJECTED" : qr.status,
      score: 0,
      results: [],
    }));

    const now = new Date();
    await BattleRoomSubmission.updateOne(
      { _id: submission._id, status: { $in: ["PENDING", "PROCESSING"] } },
      {
        $set: {
          status: "DISQUALIFIED",
          submittedAt: now,
          totalScore: 0,
          totalPassed: 0,
          totalFailed: 0,
          disqualifyReason: reason || "Proctoring violation detected",
          questionResults,
          "codingBehavior.completedEarly": false,
          "resultDelivery.status": "SKIPPED",
          "resultDelivery.error": "Disqualified submissions do not receive result emails.",
        },
      },
    );

    return res.status(200).json({
      message: "Submission disqualified. Score set to 0.",
      status: "DISQUALIFIED",
      totalScore: 0,
    });
  } catch (error) {
    console.error("Disqualify room submission error:", error.message);
    return res.status(500).json({ error: "Failed to disqualify submission." });
  }
}

/**
 * END TEST
 * POST /api/battle-rooms/:roomCode/end-test
 * - Finalizes the user's submission (marks COMPLETED if not already final),
 *   recomputes the total score, and returns the final result.
 * - Safe to call multiple times (idempotent).
 */
export async function endTest(req, res) {
  try {
    const { roomCode } = req.params;
    const userId = req.userId;

    const room = await BattleRoom.findOne(
      { roomCode: roomCode.toUpperCase(), isActive: true, isDeleted: false },
      { roomCode: 1, status: 1, endTime: 1, questions: 1 },
    ).lean();
    if (!room) {
      return res.status(404).json({ error: "Battle room not found." });
    }

    const submission = await BattleRoomSubmission.findOne({
      roomId: room._id,
      userId,
    }).lean();
    if (!submission) {
      return res
        .status(400)
        .json({ error: "You haven't joined this battle yet." });
    }

    if (
      submission.status === "COMPLETED" ||
      submission.status === "DISQUALIFIED"
    ) {
      return res.status(200).json({
        message: "Test already finalized.",
        status: submission.status,
        totalScore: submission.totalScore || 0,
        totalPassed: submission.totalPassed || 0,
        totalFailed: submission.totalFailed || 0,
      });
    }

    const totalTime = Math.max(
      1,
      Math.floor((new Date() - submission.startTime) / 1000),
    );
    const totalEdits = submission.codingBehavior?.totalEdits || 0;
    await BattleRoomSubmission.updateOne(
      { _id: submission._id, status: { $in: ["PENDING", "PROCESSING"] } },
      {
        $set: {
          status: "PROCESSING",
          endRequestedAt: new Date(),
          "codingBehavior.timePerQuestion":
            submission.totalQuestions > 0
              ? totalTime / submission.totalQuestions
              : 0,
          "codingBehavior.editFrequency": totalEdits / (totalTime / 60),
          "codingBehavior.completedEarly": !!(
            room.endTime && new Date() < room.endTime
          ),
        },
      },
    );
    await finalizeBattleRoomSubmission(submission._id);
    wakeBattleRoomVerificationWorker();
    const current = await BattleRoomSubmission.findById(
      submission._id,
      { status: 1, totalScore: 1, totalPassed: 1, totalFailed: 1 },
    ).lean();
    if (!current) {
      return res.status(404).json({ error: "Submission no longer exists." });
    }
    const isFinal = ["COMPLETED", "DISQUALIFIED"].includes(current.status);
    return res.status(isFinal ? 200 : 202).json({
      message: isFinal
        ? "Test ended. Your verified score has been finalized."
        : "Your submitted solutions are still being verified.",
      status: current.status,
      totalScore: current.totalScore || 0,
      totalPassed: current.totalPassed || 0,
      totalFailed: current.totalFailed || 0,
    });
  } catch (error) {
    console.error("End test error:", error.message);
    return res.status(500).json({ error: "Failed to end the test." });
  }
}

export async function getRoomLeaderboard(req, res) {
  try {
    const data = await getBattleRoomLeaderboard(req.params.roomCode, req.userId);
    return res.status(200).json(data);
  } catch (error) {
    console.error("Get battle room leaderboard error:", error.message);
    return res.status(error.status || 500).json({
      error: error.status ? error.message : "Failed to get leaderboard.",
    });
  }
}

export async function getUserResult(req, res) {
  try {
    const { roomCode } = req.params;
    const userId = req.userId;

    const room = await BattleRoom.findOne({
      roomCode: roomCode.toUpperCase(),
      isActive: true,
      isDeleted: false,
    });
    if (!room) {
      return res.status(404).json({ error: "Battle room not found." });
    }

    const isCreator = room.createdBy.toString() === userId.toString();
    if (room.status === "CLOSED" && !isCreator) {
      return res.status(403).json({
        error: "This battle has ended and only the creator can view it.",
      });
    }

    const submission = await BattleRoomSubmission.findOne({
      roomId: room._id,
      userId,
    }).populate("userId", "name email organization");
    if (!submission) {
      return res
        .status(404)
        .json({ error: "No submission found for you in this room." });
    }

    const allSubmissions = await BattleRoomSubmission.find({
      roomId: room._id,
      status: { $in: RANKED_SUBMISSION_STATUSES },
    }).lean();
    const totalTestCases = countRoomTestCases(room.questions);
    const rankedSubmissions = allSubmissions.filter((candidate) =>
      isBattleRoomRankedEligible(candidate, totalTestCases),
    );
    sortRoomSubmissions(rankedSubmissions);

    const rankIndex = rankedSubmissions.findIndex(
      (s) => s.userId.toString() === userId.toString(),
    );
    return res.status(200).json({
      room: {
        title: room.title,
        roomCode: room.roomCode,
        status: room.status,
        startTime: room.startTime,
        endTime: room.endTime,
        timeLimit: room.timeLimit,
        timeLimitUnit: room.timeLimitUnit,
        questionCount: room.questions.length,
      },
      submission: submission.toPublicJSON(),
      rank: rankIndex < 0 ? null : getRoomRank(rankedSubmissions, rankIndex),
      totalParticipants: rankedSubmissions.length,
    });
  } catch (error) {
    console.error("Get user result error:", error.message);
    return res.status(500).json({ error: "Failed to get user result." });
  }
}

export async function closeRoom(req, res) {
  try {
    const { roomCode } = req.params;
    const userId = req.userId;

    const room = await BattleRoom.findOne({
      roomCode: roomCode.toUpperCase(),
      isActive: true,
      isDeleted: false,
    });
    if (!room) {
      return res.status(404).json({ error: "Battle room not found." });
    }

    if (room.createdBy.toString() !== userId.toString()) {
      return res
        .status(403)
        .json({ error: "Only the room creator can close the battle." });
    }

    if (room.status === "CLOSED") {
      return res.status(400).json({ error: "Battle room is already closed." });
    }

    const result = await closeBattleRoomAndNotify(room._id);
    if (!result.closed) {
      return res.status(409).json({ error: "Battle room is already closed." });
    }

    return res.status(200).json({
      message:
        result.emailFailures > 0 || result.creatorReportEmailFailure
          ? `Battle Room closed. ${result.emailsSent} certificate emails sent; ${result.emailFailures} failed. Creator Excel report: ${result.creatorReportEmailSent ? "sent" : "pending retry"}.`
          : `Battle Room closed. Certificates and the creator Excel report were emailed successfully.`,
      totalParticipants: result.totalParticipants,
      emailsSent: result.emailsSent,
      emailFailures: result.emailFailures,
      creatorReportEmailSent: result.creatorReportEmailSent,
      creatorReportEmailFailure: result.creatorReportEmailFailure,
    });
  } catch (error) {
    console.error("Close battle room error:", error.message);
    return res.status(500).json({ error: "Failed to close battle room." });
  }
}

export async function getRoomResultDelivery(req, res) {
  try {
    const room = await BattleRoom.findOne({
      roomCode: req.params.roomCode.toUpperCase(),
      createdBy: req.userId,
      isActive: true,
      isDeleted: false,
    }).select("_id status creatorReportEmail");
    if (!room) {
      return res.status(404).json({ error: "Battle room not found." });
    }

    const submissions = await BattleRoomSubmission.find({
      roomId: room._id,
      status: "COMPLETED",
      "certificateEmail.eligible": true,
    })
      .select("participantName certificateEmail.status certificateEmail.attempts certificateEmail.attemptedAt certificateEmail.sentAt certificateEmail.error")
      .sort({ totalScore: -1, totalPassed: -1, submittedAt: 1, _id: 1 })
      .lean();
    const participants = submissions.map((submission) => ({
      name: submission.participantName,
      status: submission.certificateEmail?.status || "PENDING",
      attempts: submission.certificateEmail?.attempts || 0,
      attemptedAt: submission.certificateEmail?.attemptedAt || null,
      sentAt: submission.certificateEmail?.sentAt || null,
      error: submission.certificateEmail?.error || "",
    }));
    const counts = participants.reduce(
      (summary, participant) => {
        summary[participant.status] = (summary[participant.status] || 0) + 1;
        return summary;
      },
      {},
    );

    return res.status(200).json({
      roomStatus: room.status,
      totalParticipants: participants.length,
      counts,
      participants,
      creatorReport: {
        status: room.creatorReportEmail?.status || "PENDING",
        attempts: room.creatorReportEmail?.attempts || 0,
        attemptedAt: room.creatorReportEmail?.attemptedAt || null,
        sentAt: room.creatorReportEmail?.sentAt || null,
        error: room.creatorReportEmail?.error || "",
      },
    });
  } catch (error) {
    console.error("Get result delivery status error:", error.message);
    return res.status(500).json({ error: "Failed to get result delivery status." });
  }
}

export async function retryRoomResultDelivery(req, res) {
  try {
    const room = await BattleRoom.findOne({
      roomCode: req.params.roomCode.toUpperCase(),
      createdBy: req.userId,
      isActive: true,
      isDeleted: false,
    }).select("_id status");
    if (!room) {
      return res.status(404).json({ error: "Battle room not found." });
    }
    if (room.status !== "CLOSED") {
      return res.status(409).json({
        error: "Results can be delivered only after the room is closed.",
      });
    }

    const result = await retryBattleRoomResultDelivery(room._id);
    return res.status(200).json({
      message:
        result.emailFailures > 0 || result.creatorReportEmailFailure
          ? "Result email retry finished; some messages could not be delivered."
          : "Result email retry finished.",
      ...result,
    });
  } catch (error) {
    console.error("Retry result delivery error:", error.message);
    return res.status(500).json({ error: "Failed to retry result delivery." });
  }
}

export async function getLeaderboardByRoomCodePublic(req, res) {
  try {
    const { roomCode } = req.params;
    const userId = req.userId;

    const room = await BattleRoom.findOne({
      roomCode: roomCode.toUpperCase(),
      isActive: true,
      isDeleted: false,
    });
    if (!room) {
      return res.status(404).json({ error: "Battle room not found." });
    }

    if (room.createdBy.toString() !== userId.toString()) {
      return res.status(403).json({
        error: "Only the room creator can view the full leaderboard.",
      });
    }

    const submissions = await BattleRoomSubmission.find({
      roomId: room._id,
      status: { $in: ["COMPLETED", "DISQUALIFIED"] },
    })
      .populate("userId", "name organization")
      .lean();

    const totalTestCases = countRoomTestCases(room.questions);
    const rankedSubmissions = submissions.filter((submission) =>
      isBattleRoomRankedEligible(submission, totalTestCases),
    );
    sortRoomSubmissions(rankedSubmissions);

    const leaderboard = rankedSubmissions.map((sub, index) => ({
      rank: getRoomRank(rankedSubmissions, index),
      name: sub.teamName || sub.participantName || sub.userId?.name || "Unknown",
      teamName: (sub.teamName || "").trim(),
      organization: getLeaderboardOrganization(sub),
      totalScore: sub.totalScore,
      totalPassed: sub.totalPassed,
      totalFailed: sub.totalFailed,
      totalQuestions: sub.totalQuestions,
      status: sub.status,
      submittedAt: sub.submittedAt,
      timeToSolve: sub.questionResults.reduce(
        (s, q) => s + (q.timeToSolve || 0),
        0,
      ),
      executionTime: getRoomExecutionTime(sub),
      memoryUsed: getRoomMemoryUsed(sub),
    }));

    return res.status(200).json({
      room: room.toLeaderboardJSON(),
      leaderboard,
      isActive: room.status === "ACTIVE",
      hasEnded: room.status === "CLOSED",
    });
  } catch (error) {
    console.error("Get public leaderboard error:", error.message);
    return res.status(500).json({ error: "Failed to get leaderboard." });
  }
}

export async function getMyRooms(req, res) {
  try {
    const userId = req.userId;
    const now = new Date();

    const rooms = await BattleRoom.find({
      createdBy: userId,
      isActive: true,
      isDeleted: false,
      $or: [
        { endDate: { $gt: now } },
        {
          endDate: null,
          endTime: { $gt: now },
        },
      ],
    })
      .sort({ createdAt: -1 })
      .limit(20)
      .lean();

    const roomIds = rooms.map((room) => room._id);
    // Single grouped aggregation instead of one countDocuments() per room (N+1).
    const counts = roomIds.length
      ? await BattleRoomSubmission.aggregate([
          { $match: { roomId: { $in: roomIds } } },
          { $group: { _id: "$roomId", count: { $sum: 1 } } },
        ])
      : [];
    const countByRoom = new Map(
      counts.map((entry) => [String(entry._id), entry.count]),
    );
    const roomsWithStats = rooms.map((room) => ({
      ...room,
      participantCount: countByRoom.get(String(room._id)) || room.participantCount,
    }));

    return res.status(200).json({
      rooms: roomsWithStats.map((r) => ({
        id: r._id,
        roomCode: r.roomCode,
        title: r.title,
        status: r.status,
        timeLimit: r.timeLimit,
        timeLimitUnit: r.timeLimitUnit,
        questionCount: r.questions?.length || 0,
        participantCount: r.participantCount,
        startDate: r.startDate || r.startTime,
        endDate: r.endDate || r.endTime,
        startTime: r.startTime,
        endTime: r.endTime,
        expiresAt: r.expiresAt,
        createdAt: r.createdAt,
      })),
    });
  } catch (error) {
    console.error("Get my rooms error:", error.message);
    return res.status(500).json({ error: "Failed to get your rooms." });
  }
}

export async function getJoinedRooms(req, res) {
  try {
    const userId = req.userId;
    const now = new Date();

    const submissions = await BattleRoomSubmission.find({ userId })
      .populate(
        "roomId",
        "title roomCode status timeLimit timeLimitUnit startDate endDate startTime endTime",
      )
      .sort({ createdAt: -1 })
      .limit(20)
      .lean();

    const rooms = submissions
      .filter((s) => {
        const roomEndDate = s.roomId?.endDate || s.roomId?.endTime;
        return (
          s.roomId &&
          !s.roomId.isDeleted &&
          roomEndDate &&
          new Date(roomEndDate) > now
        );
      })
      .map((s) => ({
        id: s.roomId._id,
        roomCode: s.roomId.roomCode,
        title: s.roomId.title,
        status: s.roomId.status,
        timeLimit: s.roomId.timeLimit,
        timeLimitUnit: s.roomId.timeLimitUnit,
        startDate: s.roomId.startDate || s.roomId.startTime,
        endDate: s.roomId.endDate || s.roomId.endTime,
        startTime: s.roomId.startTime,
        endTime: s.roomId.endTime,
        teamName: (s.teamName || "").trim(),
        totalScore: s.totalScore,
        totalPassed: s.totalPassed,
        totalQuestions: s.totalQuestions,
        submissionStatus: s.status,
        submittedAt: s.submittedAt,
      }));

    return res.status(200).json({ rooms });
  } catch (error) {
    console.error("Get joined rooms error:", error.message);
    return res.status(500).json({ error: "Failed to get joined rooms." });
  }
}

export async function getDiscoverableRooms(req, res) {
  try {
    const now = new Date();
    const rooms = await BattleRoom.find({
      isActive: true,
      isDeleted: false,
      candidateAccess: "OPEN",
      status: { $ne: "CLOSED" },
      $or: [
        { endDate: { $gt: now } },
        { endDate: null, endTime: { $gt: now } },
        { endDate: null, endTime: null },
      ],
    })
      .select(
        "roomCode title description createdBy startDate endDate startTime endTime timezone status createdAt timeLimit timeLimitUnit participantCount maxParticipants teamCapacity questions._id",
      )
      .populate("createdBy", "organization")
      .sort({ createdAt: -1 })
      .limit(100)
      .lean();

    return res.status(200).json({
      rooms: rooms.map((room) => ({
        id: String(room._id),
        roomCode: room.roomCode,
        title: room.title,
        description: room.description || "",
        organization: room.createdBy?.organization || "Organisation",
        status: room.status,
        startDate: room.startDate || room.startTime,
        endDate: room.endDate || room.endTime,
        timezone: room.timezone || "UTC",
        timeLimit: room.timeLimit,
        timeLimitUnit: room.timeLimitUnit,
        participantCount: room.participantCount || 0,
        maxParticipants: room.maxParticipants,
        teamCapacity: room.teamCapacity || 1,
        questionCount: room.questions?.length || 0,
        createdAt: room.createdAt,
      })),
    });
  } catch (error) {
    console.error("Get discoverable battle rooms error:", error.message);
    return res
      .status(500)
      .json({ error: "Could not load organisation challenges." });
  }
}

export async function deleteRoom(req, res) {
  try {
    return res
      .status(403)
      .json({ error: "Battle rooms are permanent and cannot be deleted." });
    const { roomCode } = req.params;
    const userId = req.userId;

    const room = await BattleRoom.findOne({
      roomCode: roomCode.toUpperCase(),
      isActive: true,
      isDeleted: false,
    });
    if (!room) {
      return res
        .status(404)
        .json({ error: "Battle room not found or already deleted." });
    }

    if (room.createdBy.toString() !== userId.toString()) {
      return res
        .status(403)
        .json({ error: "Only the room creator can delete this battle room." });
    }

    room.isDeleted = true;
    room.deletedAt = new Date();
    await room.save();

    return res.status(200).json({
      message: "Battle room deleted successfully.",
      roomCode: room.roomCode,
    });
  } catch (error) {
    console.error("Delete battle room error:", error.message);
    return res.status(500).json({ error: "Failed to delete battle room." });
  }
}

export async function shareKey(req, res) {
  try {
    const { roomCode } = req.params;
    const userId = req.userId;

    const room = await BattleRoom.findOne({
      roomCode: roomCode.toUpperCase(),
      isActive: true,
      isDeleted: false,
    });
    if (!room) {
      return res.status(404).json({ error: "Battle room not found." });
    }

    if (room.createdBy.toString() !== userId.toString()) {
      return res
        .status(403)
        .json({ error: "Only the room creator can share the key." });
    }

    return res.status(200).json({
      message: "Room key retrieved.",
      roomKey: room.roomCode,
      room: room.toCreatorJSON(),
    });
  } catch (error) {
    console.error("Share key error:", error.message);
    return res.status(500).json({ error: "Failed to get room key." });
  }
}

/**
 * GET /api/battle-rooms/:roomCode/report
 * Creator-only structured JSON report. Authorization (room ownership) is
 * enforced inside reportService.getRoomReportData to prevent IDOR.
 */
export async function getRoomReport(req, res) {
  try {
    const data = await getRoomReportData(req.params.roomCode, req.userId);
    return res.status(200).json(data);
  } catch (error) {
    const status = error.statusCode || 500;
    if (status >= 500) console.error("Get room report error:", error.message);
    return res
      .status(status)
      .json({ error: error.message || "Failed to generate room report." });
  }
}

/**
 * GET /api/battle-rooms/:roomCode/report/pdf
 * Creator-only complete room report PDF, streamed to avoid blocking.
 */
export async function downloadRoomReportPDF(req, res) {
  try {
    await streamCompleteRoomPDF(req.params.roomCode, req.userId, res);
  } catch (error) {
    const status = error.statusCode || 500;
    if (status >= 500) console.error("Room report PDF error:", error.message);
    if (res.headersSent) return res.end();
    return res
      .status(status)
      .json({ error: error.message || "Failed to generate room report." });
  }
}

/**
 * GET /api/battle-rooms/:roomCode/report/excel
 * Creator-only room results workbook.
 */
export async function downloadRoomResultsExcel(req, res) {
  try {
    await streamRoomResultsExcel(req.params.roomCode, req.userId, res);
  } catch (error) {
    const status = error.statusCode || 500;
    if (status >= 500) console.error("Room results Excel error:", error.message);
    if (res.headersSent) return res.end();
    return res
      .status(status)
      .json({ error: error.message || "Failed to generate room results." });
  }
}

/**
 * GET /api/battle-rooms/:roomCode/report/participant/:participantId/pdf
 * Creator-only individual participant report PDF, streamed.
 */
export async function downloadParticipantReportPDF(req, res) {
  try {
    await streamParticipantReportPDF(
      req.params.roomCode,
      req.params.participantId,
      req.userId,
      res,
    );
  } catch (error) {
    const status = error.statusCode || 500;
    if (status >= 500)
      console.error("Participant report PDF error:", error.message);
    if (res.headersSent) return res.end();
    return res.status(status).json({
      error: error.message || "Failed to generate participant report.",
    });
  }
}
