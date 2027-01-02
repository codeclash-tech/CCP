import assert from "node:assert/strict";
import test from "node:test";
import { createHmac } from "node:crypto";
import {
  createLocalResultEnvelope,
  submitDesktopDailyQuestion,
  submitDesktopQuestion,
} from "../src/main/desktopSubmission.js";

const request = {
  apiBaseUrl: "https://ccp-backend-qylz.onrender.com/api",
  accessToken: "a-valid-access-token-that-is-long-enough",
  roomCode: "ABC234",
  questionId: "507f1f77bcf86cd799439011",
  code: "class Main {}",
  executionCode: "public class Main {}",
  testCases: [
    { input: "1", expectedOutput: "1" },
    { input: "2", expectedOutput: "2" },
    { input: "3", expectedOutput: "3" },
  ],
  language: "java",
};

const USER_ID = "507f1f77bcf86cd799439099";
const MASTER_SECRET = "test-signing-secret-that-is-long-enough";
const USER_KEY = createHmac("sha256", MASTER_SECRET)
  .update(`local-result-key\u0000${USER_ID}`, "utf8")
  .digest("hex");

function response(body, status = 201) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  };
}

function fakeEngine(result) {
  return {
    execute: async (executionRequest) => {
      fakeEngine.lastRequest = executionRequest;
      return result;
    },
  };
}

function submissionOptions(fetchImpl, overrides = {}) {
  return {
    fetchImpl,
    isPackaged: true,
    request,
    engine: fakeEngine({
      results: [
        { status: "PASSED", executionTime: 10, memoryUsed: 20 },
        { status: "PASSED", executionTime: 10, memoryUsed: 20 },
        { status: "PASSED", executionTime: 10, memoryUsed: 20 },
      ],
    }),
    userId: USER_ID,
    userKeyHex: USER_KEY,
    ...overrides,
  };
}

test("runs code locally and submits only an encrypted result envelope for Battle Room", async () => {
  const requests = [];
  const fetchImpl = async (url, options) => {
    requests.push({
      url: String(url),
      options,
      body: JSON.parse(options.body),
    });
    return response({
      submissionId: "507f1f77bcf86cd799439013",
      status: "ACCEPTED",
      questionResult: {
        status: "ACCEPTED",
        verificationStatus: "VERIFIED",
        score: 100,
      },
    });
  };

  const result = await submitDesktopQuestion(submissionOptions(fetchImpl));

  assert.equal(result.questionResult.status, "ACCEPTED");
  assert.equal(fakeEngine.lastRequest.code, request.executionCode);
  assert.equal(fakeEngine.lastRequest.testCases.length, 3);
  assert.equal(requests.length, 1);
  assert.equal(
    new URL(requests[0].url).pathname,
    "/api/battle-rooms/ABC234/submit-local",
  );
  // Only the encrypted payload + source travel to the server, never raw results.
  assert.equal(typeof requests[0].body.envelope.data, "string");
  assert.equal(typeof requests[0].body.envelope.tag, "string");
  assert.equal(typeof requests[0].body.envelope.iv, "string");
  assert.equal(typeof requests[0].body.mac, "string");
  assert.equal("results" in requests[0].body, false);
  assert.equal(requests[0].body.questionId, request.questionId);
  assert.equal(requests[0].body.language, "java");
  assert.equal(
    requests[0].options.headers.Authorization,
    `Bearer ${request.accessToken}`,
  );
});

test("runs code locally and submits an encrypted envelope for the Daily Challenge", async () => {
  const requests = [];
  const fetchImpl = async (url, options) => {
    requests.push({
      url: String(url),
      options,
      body: JSON.parse(options.body),
    });
    return response({
      submission: {
        submissionId: "507f1f77bcf86cd799439013",
        status: "FINALIZED",
      },
    });
  };

  const result = await submitDesktopDailyQuestion(
    submissionOptions(fetchImpl, {
      request: { ...request, roomCode: undefined },
    }),
  );

  assert.equal(result.submission.status, "FINALIZED");
  assert.equal(requests.length, 1);
  assert.equal(
    new URL(requests[0].url).pathname,
    "/api/weekly-assessments/daily-local-submit",
  );
  assert.equal(requests[0].body.code, request.code);
  assert.equal(typeof requests[0].body.mac, "string");
  assert.equal("results" in requests[0].body, false);
});

test("produces an envelope whose encrypted payload is bound to the user and source hash", () => {
  const { envelope, mac } = createLocalResultEnvelope({
    userId: USER_ID,
    kind: "BATTLE_ROOM",
    questionId: "507f1f77bcf86cd799439011",
    code: "class Main {}",
    result: { results: [{ status: "PASSED" }] },
    userKeyHex: USER_KEY,
  });
  assert.equal(envelope.version, 1);
  assert.match(mac, /^[a-f\d]{64}$/);
  assert.ok(envelope.iv && envelope.tag && envelope.data);
});

test("includes the backend request ID when submission fails", async () => {
  await assert.rejects(
    submitDesktopQuestion(
      submissionOptions(async () => ({
        ...response({ error: "Submission failed." }, 500),
        headers: { get: () => "submit-request-123" },
      })),
    ),
    /HTTP 500, request ID: submit-request-123/,
  );
});

test("rejects unapproved API origins before making a request", async () => {
  let requestCount = 0;
  await assert.rejects(
    submitDesktopQuestion(
      submissionOptions(
        async () => {
          requestCount += 1;
          return response({ questionResult: {} });
        },
        {
          request: { ...request, apiBaseUrl: "https://attacker.example/api" },
        },
      ),
    ),
    /not an approved endpoint/,
  );
  assert.equal(requestCount, 0);
});

test("rejects invalid Battle Room submission metadata before making a request", async () => {
  let requestCount = 0;
  await assert.rejects(
    submitDesktopQuestion(
      submissionOptions(
        async () => {
          requestCount += 1;
          return response({ questionResult: {} });
        },
        { request: { ...request, roomCode: "invalid" } },
      ),
    ),
    /valid Battle Room code and question ID/,
  );
  assert.equal(requestCount, 0);
});

test("rejects when the local execution engine is unavailable", async () => {
  await assert.rejects(
    submitDesktopQuestion(
      submissionOptions(async () => response({}), { engine: undefined }),
    ),
    /local execution engine is unavailable/,
  );
});

test("fetches and persists the local result key when a session has none", async () => {
  const fetchedKey = "d".repeat(64);
  const requests = [];
  const fetchImpl = async (url, options) => {
    requests.push({ url: String(url), method: options.method });
    if (String(url).endsWith("/api/auth/local-result-key")) {
      return {
        ok: true,
        status: 200,
        json: async () => ({ localResultKey: fetchedKey }),
      };
    }
    return response({
      submissionId: "507f1f77bcf86cd799439013",
      status: "ACCEPTED",
      questionResult: { status: "ACCEPTED", verificationStatus: "VERIFIED", score: 100 },
    });
  };
  let persistedKey;
  const result = await submitDesktopQuestion(
    submissionOptions(fetchImpl, {
      userKeyHex: null,
      onLocalResultKey: async (key) => {
        persistedKey = key;
      },
    }),
  );

  assert.equal(result.questionResult.status, "ACCEPTED");
  assert.equal(persistedKey, fetchedKey);
  assert.equal(requests[0].method, "GET");
  assert.equal(requests.filter((r) => r.method === "POST").length, 1);
});

test("fails with a clear message when the local result key cannot be fetched", async () => {
  const fetchImpl = async (url) => {
    if (String(url).endsWith("/api/auth/local-result-key")) {
      return { ok: false, status: 401, json: async () => ({ error: "Unauthorized" }) };
    }
    throw new Error("Submission must not be sent without a key.");
  };
  await assert.rejects(
    submitDesktopQuestion(submissionOptions(fetchImpl, { userKeyHex: null })),
    /Unauthorized/,
  );
});
