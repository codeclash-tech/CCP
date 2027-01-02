const PRODUCTION_API_HOST = "ccp-backend-qylz.onrender.com";
const REQUEST_TIMEOUT_MS = 15_000;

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
  if (
    assessmentType === "BATTLE_ROOM" &&
    (!/^[a-f\d]{24}$/i.test(request.questionId || "") ||
      !/^[A-Z0-9]{6}$/i.test(request.roomCode || ""))
  ) {
    throw new TypeError("A valid Battle Room code and question ID are required.");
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
      responseBody?.requestId ||
      response.headers?.get?.("x-request-id");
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

async function submitDesktopAuthoritative({
  assessmentType,
  fetchImpl = fetch,
  isPackaged,
  request,
}) {
  assertSubmissionRequest(request, assessmentType);
  const apiBaseUrl = getApiBaseUrl(request.apiBaseUrl, isPackaged);
  const isBattleRoom = assessmentType === "BATTLE_ROOM";
  const endpoint = isBattleRoom
    ? `battle-rooms/${request.roomCode.toUpperCase()}/submit`
    : "weekly-assessments/submit";
  const body = isBattleRoom
    ? { questionId: request.questionId, code: request.code, language: "java" }
    : { code: request.code };

  return requestJson(
    fetchImpl,
    apiEndpoint(apiBaseUrl, endpoint),
    request.accessToken,
    body,
    REQUEST_TIMEOUT_MS,
  );
}

export function submitDesktopQuestion(options) {
  return submitDesktopAuthoritative({
    ...options,
    assessmentType: "BATTLE_ROOM",
  }).then((result) => {
    if (!result.questionResult) {
      throw new Error("The Cogniclash backend returned an incomplete submission result.");
    }
    return result;
  });
}

export function submitDesktopDailyQuestion(options) {
  return submitDesktopAuthoritative({
    ...options,
    assessmentType: "DAILY_CHALLENGE",
  }).then((result) => {
    if (!result.submission?.submissionId) {
      throw new Error("The Cogniclash backend returned an incomplete submission result.");
    }
    return result;
  });
}
