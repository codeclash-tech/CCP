import {
  createCipheriv,
  createHmac,
  createHash,
  randomBytes,
} from "node:crypto";

const PRODUCTION_API_HOST = "ccp-backend-qylz.onrender.com";
const REQUEST_TIMEOUT_MS = 20_000;
const ENVELOPE_VERSION = 1;

function getApiBaseUrl(rawUrl, isPackaged) {
  let apiUrl;
  try {
    apiUrl = new URL(rawUrl);
  } catch {
    throw new TypeError("A valid Cogniclash API URL is required.");
  }
  const isLocalDevelopment =
    !isPackaged &&
    ["localhost", "127.0.0.1"].includes(apiUrl.hostname) &&
    apiUrl.port === "5000" &&
    apiUrl.protocol === "http:";
  const isProduction =
    apiUrl.protocol === "https:" && apiUrl.hostname === PRODUCTION_API_HOST;
  if (
    (!isLocalDevelopment && !isProduction) ||
    apiUrl.username ||
    apiUrl.password ||
    apiUrl.search ||
    apiUrl.hash ||
    !apiUrl.pathname.replace(/\/+$/, "").endsWith("/api")
  ) {
    throw new TypeError("The Cogniclash API URL is not an approved endpoint.");
  }
  apiUrl.pathname = apiUrl.pathname.replace(/\/+$/, "");
  return apiUrl;
}

function assertSubmissionRequest(request, assessmentType) {
  if (!request || typeof request !== "object" || Array.isArray(request)) {
    throw new TypeError("A desktop submission request is required.");
  }
  if (
    typeof request.code !== "string" ||
    !request.code.trim() ||
    request.code.length > 50_000
  ) {
    throw new TypeError("Java source code must contain 1 to 50000 characters.");
  }
  if (
    typeof request.accessToken !== "string" ||
    request.accessToken.length < 16 ||
    request.accessToken.length > 8_192
  ) {
    throw new TypeError("An authenticated desktop session is required.");
  }
  if (assessmentType === "BATTLE_ROOM") {
    if (
      !/^[a-f\d]{24}$/i.test(request.questionId || "") ||
      !/^[A-Z0-9]{6}$/i.test(request.roomCode || "")
    ) {
      throw new TypeError(
        "A valid Battle Room code and question ID are required.",
      );
    }
  }
  if (
    request.language !== undefined &&
    String(request.language).toLowerCase() !== "java"
  ) {
    throw new TypeError("Only Java submissions are supported.");
  }
}

async function requestJson(fetchImpl, url, accessToken, body, timeoutMs) {
  const response = await fetchImpl(url, {
    method: "POST",
    redirect: "error",
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(timeoutMs),
  });
  const responseBody = await response.json().catch(() => null);
  if (!response.ok) {
    const message =
      responseBody?.error ||
      responseBody?.message ||
      `The Cogniclash backend returned HTTP ${response.status}.`;
    const requestId =
      responseBody?.requestId || response.headers?.get?.("x-request-id");
    throw new Error(
      `${message} (HTTP ${response.status}${requestId ? `, request ID: ${requestId}` : ""})`,
    );
  }
  if (!responseBody || typeof responseBody !== "object") {
    throw new Error("The Cogniclash backend returned an invalid response.");
  }
  return responseBody;
}

function apiEndpoint(apiBaseUrl, endpointPath) {
  const basePath = apiBaseUrl.pathname.replace(/\/+$/, "");
  const endpoint = endpointPath.replace(/^\/+/, "");
  return new URL(`${basePath}/${endpoint}`, apiBaseUrl.origin);
}

async function fetchLocalResultKey({ apiBaseUrl, accessToken, fetchImpl }) {
  const response = await fetchImpl(
    apiEndpoint(apiBaseUrl, "auth/local-result-key"),
    {
      method: "GET",
      redirect: "error",
      headers: { Authorization: `Bearer ${accessToken}` },
      signal: AbortSignal.timeout(15_000),
    },
  );
  const body = await response.json().catch(() => null);
  if (!response.ok) {
    const message =
      body?.error ||
      `Could not obtain the local result key (HTTP ${response.status}).`;
    throw new Error(message);
  }
  const key = body?.localResultKey;
  if (typeof key !== "string" || !/^[a-f\d]{64}$/i.test(key)) {
    throw new Error("The server returned an invalid local result key.");
  }
  return key;
}

function canonicalize(value) {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (value && typeof value === "object") {
    const out = {};
    for (const key of Object.keys(value).sort()) {
      out[key] = canonicalize(value[key]);
    }
    return out;
  }
  return value;
}

function canonicalJson(value) {
  return JSON.stringify(canonicalize(value));
}

function envelopeKeysFromUserKey(userKeyHex) {
  const raw = Buffer.from(String(userKeyHex), "hex");
  if (raw.length !== 32) {
    throw new Error(
      "The local result key is invalid. Sign in again to resubmit.",
    );
  }
  return {
    encryptionKey: createHmac("sha256", raw)
      .update("local-result-enc\u0000", "utf8")
      .digest(),
    signingKey: createHmac("sha256", raw)
      .update("local-result-mac\u0000", "utf8")
      .digest(),
  };
}

function signEnvelope(signingKey, userId, envelope, timestamp) {
  const context = JSON.stringify({
    userId: String(userId),
    timestamp: Number(timestamp),
    version: envelope.version,
  });
  const body = JSON.stringify({
    iv: envelope.iv,
    tag: envelope.tag,
    data: envelope.data,
  });
  return createHmac("sha256", signingKey)
    .update(`${context}\n${body}`, "utf8")
    .digest("hex");
}

/**
 * Build the encrypted + signed envelope for a local execution result.
 * Mirrors backend/src/services/localResultEnvelope.js exactly.
 */
export function createLocalResultEnvelope({
  userId,
  kind,
  questionId,
  code,
  result,
  userKeyHex,
  timestamp = Date.now(),
}) {
  if (typeof userKeyHex !== "string" || !/^[a-f\d]{64}$/i.test(userKeyHex)) {
    throw new Error(
      "The local result key is missing. Sign in again to resubmit.",
    );
  }
  const { encryptionKey, signingKey } = envelopeKeysFromUserKey(userKeyHex);
  const sourceHash = createHash("sha256")
    .update(String(code || ""), "utf8")
    .digest("hex");
  const payload = {
    kind,
    questionId: String(questionId),
    sourceHash,
    result: result || {},
    timestamp,
  };
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", encryptionKey, iv);
  const encrypted = Buffer.concat([
    cipher.update(Buffer.from(canonicalJson(payload), "utf8")),
    cipher.final(),
  ]);
  const tag = cipher.getAuthTag();
  const envelope = {
    version: ENVELOPE_VERSION,
    iv: iv.toString("base64"),
    tag: tag.toString("base64"),
    data: encrypted.toString("base64"),
    timestamp,
  };
  const mac = signEnvelope(signingKey, userId, envelope, timestamp);
  return { envelope, mac };
}

function normalizeLocalExecutionResult(execution) {
  const results = Array.isArray(execution?.results) ? execution.results : [];
  return {
    results: results.map((item, index) => ({
      testCase: index + 1,
      status: String(item?.status || "").toUpperCase(),
      executionTime: Number(item?.executionTime) || 0,
      memoryUsed: Number(item?.memoryUsed) || 0,
    })),
  };
}

/**
 * Execute the participant's program in the local engine and send only the
 * encrypted result to the server. The server never runs the code.
 */
async function submitDesktopLocalResult({
  assessmentType,
  engine,
  fetchImpl = fetch,
  isPackaged,
  onLocalResultKey,
  request,
  userId,
  userKeyHex,
}) {
  assertSubmissionRequest(request, assessmentType);
  if (!engine || typeof engine.execute !== "function") {
    throw new Error("The local execution engine is unavailable.");
  }
  if (typeof userId !== "string" || !userId) {
    throw new Error("An authenticated desktop session is required.");
  }
  const apiBaseUrl = getApiBaseUrl(request.apiBaseUrl, isPackaged);
  const testCases = Array.isArray(request.testCases) ? request.testCases : [];
  if (testCases.length === 0) {
    throw new TypeError("No test cases are available for this question.");
  }

  // Sessions created before the per-user key existed have no stored key.
  // Fetch it from the authenticated endpoint and let the caller persist it.
  let resolvedKeyHex = userKeyHex;
  if (
    typeof resolvedKeyHex !== "string" ||
    !/^[a-f\d]{64}$/i.test(resolvedKeyHex)
  ) {
    resolvedKeyHex = await fetchLocalResultKey({
      apiBaseUrl,
      accessToken: request.accessToken,
      fetchImpl,
    });
    if (typeof onLocalResultKey === "function") {
      try {
        await onLocalResultKey(resolvedKeyHex);
      } catch {
        // Non-fatal: the submission still proceeds with the fetched key.
      }
    }
  }

  const execution = await engine.execute({
    code: request.executionCode || request.code,
    language: request.language || "java",
    testCases,
  });
  const result = normalizeLocalExecutionResult(execution);
  const { envelope, mac } = createLocalResultEnvelope({
    userId,
    kind: assessmentType,
    questionId:
      assessmentType === "BATTLE_ROOM"
        ? request.questionId
        : String(request.questionId || ""),
    code: request.code,
    result,
    userKeyHex: resolvedKeyHex,
  });

  const isBattleRoom = assessmentType === "BATTLE_ROOM";
  const endpoint = isBattleRoom
    ? `battle-rooms/${request.roomCode.toUpperCase()}/submit-local`
    : "weekly-assessments/daily-local-submit";
  const body = isBattleRoom
    ? {
        questionId: request.questionId,
        code: request.code,
        language: "java",
        envelope,
        mac,
      }
    : { code: request.code, envelope, mac };

  return requestJson(
    fetchImpl,
    apiEndpoint(apiBaseUrl, endpoint),
    request.accessToken,
    body,
    REQUEST_TIMEOUT_MS,
  );
}

function decodeUserIdFromToken(accessToken) {
  try {
    const payload = JSON.parse(
      Buffer.from(
        String(accessToken).split(".")[1] || "",
        "base64url",
      ).toString("utf8"),
    );
    return payload?.userId || payload?.id || payload?.sub || "";
  } catch {
    return "";
  }
}

export function submitDesktopQuestion(options) {
  return submitDesktopLocalResult({
    ...options,
    assessmentType: "BATTLE_ROOM",
    userId:
      options.userId || decodeUserIdFromToken(options.request?.accessToken),
  }).then((result) => {
    if (!result.questionResult) {
      throw new Error(
        "The Cogniclash backend returned an incomplete submission result.",
      );
    }
    return result;
  });
}

export function submitDesktopDailyQuestion(options) {
  return submitDesktopLocalResult({
    ...options,
    assessmentType: "DAILY_CHALLENGE",
    userId:
      options.userId || decodeUserIdFromToken(options.request?.accessToken),
  }).then((result) => {
    if (!result.submission?.submissionId) {
      throw new Error(
        "The Cogniclash backend returned an incomplete submission result.",
      );
    }
    return result;
  });
}
