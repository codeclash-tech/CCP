import assert from "node:assert/strict";
import test from "node:test";
import {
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

function response(body, status = 202) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  };
}

function submissionOptions(fetchImpl, overrides = {}) {
  return {
    fetchImpl,
    isPackaged: true,
    request,
    ...overrides,
  };
}

test("submits Battle Room source for authoritative server verification", async () => {
  const requests = [];
  const fetchImpl = async (url, options) => {
    requests.push({ url: String(url), options, body: JSON.parse(options.body) });
    return response({
      submissionId: "507f1f77bcf86cd799439013",
      status: "PROCESSING",
      questionResult: { status: "PROCESSING" },
    });
  };

  const result = await submitDesktopQuestion(submissionOptions(fetchImpl));

  assert.equal(result.questionResult.status, "PROCESSING");
  assert.equal(requests.length, 1);
  assert.equal(
    new URL(requests[0].url).pathname,
    "/api/battle-rooms/ABC234/submit",
  );
  assert.deepEqual(requests[0].body, {
    questionId: request.questionId,
    code: request.code,
    language: "java",
  });
  assert.equal(
    requests[0].options.headers.Authorization,
    `Bearer ${request.accessToken}`,
  );
});

test("submits Daily Challenge source to the authoritative endpoint", async () => {
  const requests = [];
  const fetchImpl = async (url, options) => {
    requests.push({ url: String(url), options, body: JSON.parse(options.body) });
    return response({
      submission: {
        submissionId: "507f1f77bcf86cd799439013",
        status: "PENDING_VERIFICATION",
      },
    });
  };

  const result = await submitDesktopDailyQuestion(
    submissionOptions(fetchImpl, { request: { ...request, roomCode: undefined } }),
  );

  assert.equal(result.submission.status, "PENDING_VERIFICATION");
  assert.equal(requests.length, 1);
  assert.equal(
    new URL(requests[0].url).pathname,
    "/api/weekly-assessments/submit",
  );
  assert.deepEqual(requests[0].body, { code: request.code });
  assert.equal(
    requests[0].options.headers.Authorization,
    `Bearer ${request.accessToken}`,
  );
});

test("includes the backend request ID when submission fails", async () => {
  await assert.rejects(
    submitDesktopQuestion(
      submissionOptions(
        async () => ({
          ...response({ error: "Submission failed." }, 500),
          headers: { get: () => "submit-request-123" },
        }),
      ),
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
