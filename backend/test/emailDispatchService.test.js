import assert from "node:assert/strict";
import test from "node:test";

process.env.NODE_ENV = "development";
process.env.RESEND_API_KEY = "";
process.env.EMAIL_FROM = "";

const { sendVerificationEmail } = await import(
  "../src/services/emailDispatchService.js"
);
const {
  sendBattleRoomResultsEmail,
  sendChallengeCompletionEmail,
} = await import("../src/services/emailService.js");
const certificatePdf = Buffer.from("%PDF-certificate-test");

test("sends the existing verification email through Resend", async () => {
  const originalFetch = globalThis.fetch;
  const originalApiKey = process.env.RESEND_API_KEY;
  const originalEmailFrom = process.env.EMAIL_FROM;
  let requestBody;
  let authorizationHeaderPresent;
  let requestUrl;

  globalThis.fetch = async (url, request) => {
    requestUrl = url;
    authorizationHeaderPresent = new Headers(request.headers).has(
      "authorization",
    );
    requestBody = JSON.parse(request.body);
    return new Response(JSON.stringify({ id: "email-test-id" }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  };

  try {
    process.env.RESEND_API_KEY = "unit-test-key";
    process.env.EMAIL_FROM = "CodeClash <no-reply@example.com>";
    const result = await sendVerificationEmail("person@example.com", "012345");

    assert.equal(result.success, true);
    assert.equal(result.messageId, "email-test-id");
    assert.equal(requestUrl, "https://api.resend.com/emails");
    assert.equal(authorizationHeaderPresent, true);
    assert.equal(requestBody.from, "CodeClash <no-reply@example.com>");
    assert.deepEqual(requestBody.to, ["person@example.com"]);
    assert.equal(requestBody.subject, "Verify your COGNICLASH account");
    assert.match(requestBody.html, /name="viewport"/);
    assert.match(requestBody.html, /012345/);
    assert.match(requestBody.text, /012345/);
    assert.match(requestBody.html, /expires in 5 minutes/);
  } finally {
    globalThis.fetch = originalFetch;
    process.env.RESEND_API_KEY = originalApiKey;
    process.env.EMAIL_FROM = originalEmailFrom;
  }
});

test("uses the password-reset purpose and subject", async () => {
  const originalFetch = globalThis.fetch;
  const originalApiKey = process.env.RESEND_API_KEY;
  const originalEmailFrom = process.env.EMAIL_FROM;
  let requestBody;

  globalThis.fetch = async (_url, request) => {
    requestBody = JSON.parse(request.body);
    return new Response(JSON.stringify({ id: "reset-email-id" }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  };

  try {
    process.env.RESEND_API_KEY = "unit-test-key";
    process.env.EMAIL_FROM = "CodeClash <no-reply@example.com>";
    const result = await sendVerificationEmail(
      "person@example.com",
      "012345",
      { purpose: "password-reset" },
    );

    assert.equal(result.success, true);
    assert.equal(requestBody.subject, "Reset your COGNICLASH password");
    assert.match(requestBody.html, /Your password reset code/);
  } finally {
    globalThis.fetch = originalFetch;
    process.env.RESEND_API_KEY = originalApiKey;
    process.env.EMAIL_FROM = originalEmailFrom;
  }
});

test("uses the creator-verification purpose and expiry in the email", async () => {
  const originalFetch = globalThis.fetch;
  const originalApiKey = process.env.RESEND_API_KEY;
  const originalEmailFrom = process.env.EMAIL_FROM;
  let requestBody;

  globalThis.fetch = async (_url, request) => {
    requestBody = JSON.parse(request.body);
    return new Response(JSON.stringify({ id: "creator-email-id" }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  };

  try {
    process.env.RESEND_API_KEY = "unit-test-key";
    process.env.EMAIL_FROM = "CodeClash <no-reply@example.com>";
    const result = await sendVerificationEmail(
      "person@example.com",
      "012345",
      { ttlMinutes: 2, purpose: "creator-verification" },
    );

    assert.equal(result.success, true);
    assert.equal(
      requestBody.subject,
      "Verify your email to create a COGNICLASH battle",
    );
    assert.match(requestBody.html, /Your creator verification code/);
    assert.match(requestBody.text, /expires in 2 minutes/);
  } finally {
    globalThis.fetch = originalFetch;
    process.env.RESEND_API_KEY = originalApiKey;
    process.env.EMAIL_FROM = originalEmailFrom;
  }
});

test("sends concise completion email without results or question details", async () => {
  const originalFetch = globalThis.fetch;
  const originalApiKey = process.env.RESEND_API_KEY;
  const originalEmailFrom = process.env.EMAIL_FROM;
  let requestBody;

  globalThis.fetch = async (url, request) => {
    assert.equal(url, "https://api.resend.com/emails");
    requestBody = JSON.parse(request.body);
    return new Response(JSON.stringify({ id: "completion-email-id" }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  };

  try {
    process.env.RESEND_API_KEY = "unit-test-key";
    process.env.EMAIL_FROM = "CodeClash <no-reply@example.com>";
    const result = await sendChallengeCompletionEmail({
      email: "person@example.com",
      userName: "Developer",
      challengeName: "Algorithms Room",
      challengeType: "BATTLE_ROOM",
      certificatePdf,
      certificateFilename: "battle-room.pdf",
    });

    assert.equal(result.success, true);
    assert.equal(requestBody.from, "CodeClash <no-reply@example.com>");
    assert.deepEqual(requestBody.to, ["person@example.com"]);
    assert.equal(
      requestBody.subject,
      "Battle Room completed",
    );
    assert.match(requestBody.text, /Congratulations, Developer!/);
    assert.match(requestBody.text, /successfully completed Algorithms Room/);
    assert.match(requestBody.text, /certificate is attached as a PDF/);
    assert.match(requestBody.text, /https:\/\/amux\.in/);
    assert.match(requestBody.text, /startups, and companies can host coding events/i);
    assert.match(requestBody.text, /daily coding challenges to support placement preparation/i);
    assert.match(requestBody.text, /mention Cogniclash at amux\.in/i);
    assert.match(requestBody.html, /href="https:\/\/amux\.in"/);
    assert.match(requestBody.html, /LinkedIn or elsewhere/);
    assert.equal(requestBody.attachments[0].filename, "battle-room.pdf");
    assert.equal(requestBody.attachments[0].content_type, "application/pdf");
    assert.equal(
      Buffer.from(requestBody.attachments[0].content, "base64").toString(),
      certificatePdf.toString(),
    );
    assert.doesNotMatch(requestBody.text, /score|rank|question|test case|result/i);
    assert.doesNotMatch(requestBody.html, /score|rank|question|test case|result/i);
  } finally {
    globalThis.fetch = originalFetch;
    process.env.RESEND_API_KEY = originalApiKey;
    process.env.EMAIL_FROM = originalEmailFrom;
  }
});

test("emails the creator an Excel workbook with the battle results", async () => {
  const originalFetch = globalThis.fetch;
  const originalApiKey = process.env.RESEND_API_KEY;
  const originalEmailFrom = process.env.EMAIL_FROM;
  const workbook = Buffer.from("excel-workbook-test");
  let requestBody;

  globalThis.fetch = async (url, request) => {
    assert.equal(url, "https://api.resend.com/emails");
    requestBody = JSON.parse(request.body);
    return new Response(JSON.stringify({ id: "room-report-email-id" }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  };

  try {
    process.env.RESEND_API_KEY = "unit-test-key";
    process.env.EMAIL_FROM = "CodeClash <no-reply@example.com>";
    const result = await sendBattleRoomResultsEmail({
      email: "creator@example.com",
      creatorName: "Room Creator",
      challengeName: "Algorithms Room",
      workbook,
      filename: "room-results-ABC123.xlsx",
    });

    assert.equal(result.success, true);
    assert.deepEqual(requestBody.to, ["creator@example.com"]);
    assert.equal(requestBody.subject, "Battle results: Algorithms Room");
    assert.equal(
      requestBody.attachments[0].filename,
      "room-results-ABC123.xlsx",
    );
    assert.equal(
      requestBody.attachments[0].content_type,
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    );
    assert.equal(
      Buffer.from(requestBody.attachments[0].content, "base64").toString(),
      workbook.toString(),
    );
  } finally {
    globalThis.fetch = originalFetch;
    process.env.RESEND_API_KEY = originalApiKey;
    process.env.EMAIL_FROM = originalEmailFrom;
  }
});

test("does not send completion emails without a valid challenge name", async () => {
  const originalFetch = globalThis.fetch;
  let fetchCalled = false;
  globalThis.fetch = async () => {
    fetchCalled = true;
    throw new Error("Resend must not receive incomplete result data.");
  };

  try {
    const result = await sendChallengeCompletionEmail({
      email: "person@example.com",
      userName: "Developer",
      challengeName: "",
      challengeType: "BATTLE_ROOM",
    });

    assert.equal(result.success, false);
    assert.match(result.error, /completed challenge/);
    assert.equal(fetchCalled, false);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("identifies a daily challenge without exposing its problem or result", async () => {
  const originalFetch = globalThis.fetch;
  const originalApiKey = process.env.RESEND_API_KEY;
  const originalEmailFrom = process.env.EMAIL_FROM;
  let requestBody;

  globalThis.fetch = async (_url, request) => {
    requestBody = JSON.parse(request.body);
    return new Response(JSON.stringify({ id: "daily-completion-email-id" }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  };

  try {
    process.env.RESEND_API_KEY = "unit-test-key";
    process.env.EMAIL_FROM = "CodeClash <no-reply@example.com>";
    const result = await sendChallengeCompletionEmail({
      email: "person@example.com",
      userName: "Developer",
      challengeName: "Daily Challenge",
      challengeType: "DAILY_CHALLENGE",
      certificatePdf,
    });

    assert.equal(result.success, true);
    assert.equal(requestBody.subject, "Daily Challenge completed");
    assert.equal(requestBody.attachments[0].content_type, "application/pdf");
    assert.match(requestBody.text, /successfully completed Daily Challenge/);
    assert.doesNotMatch(requestBody.text, /score|rank|question|test case|result/i);
    assert.doesNotMatch(requestBody.html, /score|rank|question|test case|result/i);
  } finally {
    globalThis.fetch = originalFetch;
    process.env.RESEND_API_KEY = originalApiKey;
    process.env.EMAIL_FROM = originalEmailFrom;
  }
});

test("rejects an invalid recipient without calling Resend", async () => {
  const originalFetch = globalThis.fetch;
  let fetchCalled = false;
  globalThis.fetch = async () => {
    fetchCalled = true;
    throw new Error("Resend must not be called for invalid emails.");
  };

  try {
    const result = await sendVerificationEmail("not-an-email", "012345");
    assert.deepEqual(result, { success: false, reason: "INVALID_EMAIL" });
    assert.equal(fetchCalled, false);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("returns a safe failure when Resend rejects the request", async () => {
  const originalFetch = globalThis.fetch;
  const originalApiKey = process.env.RESEND_API_KEY;
  const originalEmailFrom = process.env.EMAIL_FROM;
  const originalConsoleError = console.error;
  const errors = [];

  globalThis.fetch = async () =>
    new Response(
      JSON.stringify({
        name: "validation_error",
        message: "Invalid API key",
        statusCode: 401,
      }),
      {
        status: 401,
        headers: { "content-type": "application/json" },
      },
    );
  console.error = (...args) => errors.push(args.join(" "));

  try {
    process.env.RESEND_API_KEY = "unit-test-key";
    process.env.EMAIL_FROM = "CodeClash <no-reply@example.com>";
    const result = await sendVerificationEmail("person@example.com", "987654");

    assert.deepEqual(result, { success: false, reason: "RESEND_FAILED" });
    assert.match(errors.join("\n"), /Resend/);
    assert.doesNotMatch(errors.join("\n"), /987654/);
  } finally {
    globalThis.fetch = originalFetch;
    console.error = originalConsoleError;
    process.env.RESEND_API_KEY = originalApiKey;
    process.env.EMAIL_FROM = originalEmailFrom;
  }
});

test("fails clearly when required Resend configuration is missing", async () => {
  const originalApiKey = process.env.RESEND_API_KEY;
  const originalEmailFrom = process.env.EMAIL_FROM;
  const originalConsoleError = console.error;
  const errors = [];
  console.error = (...args) => errors.push(args.join(" "));

  try {
    process.env.RESEND_API_KEY = "";
    process.env.EMAIL_FROM = "CodeClash <no-reply@example.com>";
    const missingKeyResult = await sendVerificationEmail(
      "person@example.com",
      "012345",
    );
    assert.deepEqual(missingKeyResult, {
      success: false,
      reason: "RESEND_FAILED",
    });
    assert.match(errors.join("\n"), /RESEND_API_KEY is not configured/);

    errors.length = 0;
    process.env.RESEND_API_KEY = "unit-test-key";
    process.env.EMAIL_FROM = "";
    const missingSenderResult = await sendVerificationEmail(
      "person@example.com",
      "012345",
    );
    assert.deepEqual(missingSenderResult, {
      success: false,
      reason: "RESEND_FAILED",
    });
    assert.match(errors.join("\n"), /EMAIL_FROM is not configured/);
  } finally {
    console.error = originalConsoleError;
    process.env.RESEND_API_KEY = originalApiKey;
    process.env.EMAIL_FROM = originalEmailFrom;
  }
});
