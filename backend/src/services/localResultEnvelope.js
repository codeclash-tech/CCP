import {
  createCipheriv,
  createDecipheriv,
  createHmac,
  createHash,
  randomBytes,
  timingSafeEqual,
} from "node:crypto";

/**
 * Local-result envelope protocol.
 *
 * Run and Submit both execute code in the participant's local engine. Only the
 * finished execution result is sent to the server, wrapped in an encrypted and
 * signed envelope (AES-256-GCM + HMAC-SHA256).
 *
 * Key material: at login the server issues a per-user key derived from its
 * master signing secret and the user id (`issueLocalResultKey`). The desktop
 * stores that key in OS-level secure storage and uses it for every submission.
 * Because only that user's key ever leaves the server in their login response,
 * a leaked desktop install cannot forge another user's submission, and the
 * master secret never ships in the app.
 *
 *   encryptionKey = HMAC("local-result-enc\0<userId>", master)
 *   signingKey    = HMAC("local-result-mac\0<userId>", master)
 *   iv            = random 12 bytes
 *   data/tag      = AES-256-GCM(canonical JSON payload)
 *   mac           = HMAC(signingKey, context + "\n" + body)
 *
 * Both sides derive the same keys from the per-user key: the desktop from the
 * key it was given at login, the server from `userId` + its master secret.
 */

export const LOCAL_RESULT_ENVELOPE_VERSION = 1;

export const LOCAL_RESULT_MAX_PAYLOAD_CHARS = 400_000;
export const LOCAL_RESULT_MAX_RESULTS = 50;

export class LocalResultEnvelopeError extends Error {
  constructor(message) {
    super(message);
    this.name = "LocalResultEnvelopeError";
  }
}

function masterSecret() {
  const secret =
    process.env.LOCAL_RESULT_SIGNING_SECRET ||
    process.env.JWT_SECRET ||
    "";
  if (typeof secret !== "string" || secret.length < 16) {
    throw new LocalResultEnvelopeError(
      "Local result signing is not configured on this server.",
    );
  }
  return secret;
}

function deriveMaster(userId, secret) {
  return createHmac("sha256", secret)
    .update(`local-result-key\u0000${String(userId)}`, "utf8")
    .digest();
}

/**
 * Per-user key returned at login. 32 bytes hex. The desktop stores it in
 * safeStorage and passes it to its local-submission code.
 */
export function issueLocalResultKey(userId) {
  return deriveMaster(userId, masterSecret()).toString("hex");
}

/**
 * Derive the encryption + signing keys from the per-user key material.
 * Accepts the 32-byte hex key issued at login (desktop) or the raw master
 * secret path (server) — both produce identical values for the same user.
 */
export function deriveEnvelopeKeysFromUserKey(userKeyHex) {
  const raw = Buffer.from(String(userKeyHex), "hex");
  if (raw.length !== 32) {
    throw new LocalResultEnvelopeError("Invalid local result key.");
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

/** Server-side: derive the same keys from userId + master secret. */
export function deriveEnvelopeKeysForUser(userId) {
  return deriveEnvelopeKeysFromUserKey(
    deriveMaster(userId, masterSecret()).toString("hex"),
  );
}

/**
 * Canonical JSON for HMAC. Keys sorted recursively so the MAC is deterministic
 * between the browser/desktop client and the server.
 */
export function canonicalizeValue(value) {
  if (Array.isArray(value)) return value.map(canonicalizeValue);
  if (value && typeof value === "object") {
    const out = {};
    for (const key of Object.keys(value).sort()) {
      out[key] = canonicalizeValue(value[key]);
    }
    return out;
  }
  return value;
}

export function canonicalJson(value) {
  return JSON.stringify(canonicalizeValue(value));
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
 * Wrap a local execution result + source for transport.
 */
export function createLocalResultEnvelope({
  userId,
  kind,
  questionId,
  sourceHash,
  result,
  timestamp = Date.now(),
  userKeyHex,
}) {
  const userKey = userKeyHex || issueLocalResultKey(userId);
  const { encryptionKey, signingKey } = deriveEnvelopeKeysFromUserKey(userKey);
  const payload = {
    kind,
    questionId: String(questionId),
    sourceHash: String(sourceHash || ""),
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
    version: LOCAL_RESULT_ENVELOPE_VERSION,
    iv: iv.toString("base64"),
    tag: tag.toString("base64"),
    data: encrypted.toString("base64"),
    timestamp,
  };
  const mac = signEnvelope(signingKey, userId, envelope, timestamp);
  return {
    envelope,
    mac,
  };
}

/**
 * Verify and decrypt an envelope. Throws LocalResultEnvelopeError on any
 * tampering, wrong user, wrong kind, expired timestamp, or malformed data.
 */
export function openLocalResultEnvelope({
  userId,
  envelope,
  mac,
  expectedKind,
  now = Date.now(),
}) {
  if (!envelope || typeof envelope !== "object" || Array.isArray(envelope)) {
    throw new LocalResultEnvelopeError("Submission payload is missing.");
  }
  if (typeof mac !== "string" || !/^[a-f\d]{64}$/i.test(mac)) {
    throw new LocalResultEnvelopeError("Submission signature is invalid.");
  }
  const timestamp = Number(envelope.timestamp);
  if (!Number.isFinite(timestamp) || Math.abs(now - timestamp) > 10 * 60 * 1000) {
    throw new LocalResultEnvelopeError(
      "Submission envelope has expired. Please retry.",
    );
  }
  if (envelope.version !== LOCAL_RESULT_ENVELOPE_VERSION) {
    throw new LocalResultEnvelopeError(
      "Submission envelope version is unsupported.",
    );
  }
  if (
    typeof envelope.iv !== "string" ||
    typeof envelope.tag !== "string" ||
    typeof envelope.data !== "string" ||
    envelope.data.length > LOCAL_RESULT_MAX_PAYLOAD_CHARS
  ) {
    throw new LocalResultEnvelopeError("Submission payload is malformed.");
  }

  const { encryptionKey, signingKey } = deriveEnvelopeKeysForUser(userId);
  const expectedMac = signEnvelope(signingKey, userId, envelope, timestamp);
  const supplied = Buffer.from(mac, "hex");
  const expected = Buffer.from(expectedMac, "hex");
  if (supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) {
    throw new LocalResultEnvelopeError("Submission signature is invalid.");
  }

  let payload;
  try {
    const decipher = createDecipheriv(
      "aes-256-gcm",
      encryptionKey,
      Buffer.from(envelope.iv, "base64"),
    );
    decipher.setAuthTag(Buffer.from(envelope.tag, "base64"));
    const plaintext = Buffer.concat([
      decipher.update(Buffer.from(envelope.data, "base64")),
      decipher.final(),
    ]);
    payload = JSON.parse(plaintext.toString("utf8"));
  } catch {
    throw new LocalResultEnvelopeError("Submission payload could not be verified.");
  }

  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    throw new LocalResultEnvelopeError("Submission payload could not be verified.");
  }
  if (expectedKind && payload.kind !== expectedKind) {
    throw new LocalResultEnvelopeError(
      "Submission payload does not match this endpoint.",
    );
  }
  const payloadUserId = payload.userId;
  if (payloadUserId && String(payloadUserId) !== String(userId)) {
    throw new LocalResultEnvelopeError(
      "Submission payload belongs to another user.",
    );
  }
  return payload;
}

const ACCEPTED_TEST_STATUSES = new Set(["PASSED", "ACCEPTED"]);
const FAILED_TEST_STATUSES = new Set([
  "FAILED",
  "WRONG_ANSWER",
  "COMPILATION_ERROR",
  "COMPILE_ERROR",
  "RUNTIME_ERROR",
  "TIME_LIMIT_EXCEEDED",
  "MEMORY_LIMIT_EXCEEDED",
  "SYSTEM_ERROR",
  "SECURITY_VIOLATION",
  "INTERNAL_ENGINE_ERROR",
  "OUTPUT_LIMIT_EXCEEDED",
]);

/**
 * Extract a normalized per-test pass/fail list from the decrypted payload.
 */
export function normalizeLocalResult({
  result,
  expectedTestCount,
  maxExecutionTimeMs = 300_000,
}) {
  if (!result || typeof result !== "object" || Array.isArray(result)) {
    throw new LocalResultEnvelopeError("Local execution result is missing.");
  }
  if (
    !Array.isArray(result.results) ||
    result.results.length !== expectedTestCount ||
    result.results.length > LOCAL_RESULT_MAX_RESULTS
  ) {
    throw new LocalResultEnvelopeError(
      "Local execution result does not match the configured test cases.",
    );
  }

  let passed = 0;
  const normalized = result.results.map((item, index) => {
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      throw new LocalResultEnvelopeError(`Local test result ${index + 1} is invalid.`);
    }
    const status = String(item.status || "").toUpperCase();
    if (!ACCEPTED_TEST_STATUSES.has(status) && !FAILED_TEST_STATUSES.has(status)) {
      throw new LocalResultEnvelopeError(
        `Local test result ${index + 1} has an unsupported status.`,
      );
    }
    const executionTime = Number.isFinite(Number(item.executionTime))
      ? Math.max(0, Number(item.executionTime))
      : 0;
    const memoryUsed = Number.isFinite(Number(item.memoryUsed))
      ? Math.max(0, Number(item.memoryUsed))
      : 0;
    const casePassed = ACCEPTED_TEST_STATUSES.has(status);
    if (casePassed) passed += 1;
    return {
      testCase: index + 1,
      status: casePassed ? "PASSED" : "WRONG_ANSWER",
      passed: casePassed,
      executionTime: Math.min(executionTime, maxExecutionTimeMs),
      memoryUsed,
    };
  });

  const total = normalized.length;
  if (passed < 0 || passed > total) {
    throw new LocalResultEnvelopeError("Local execution result counts are invalid.");
  }
  const accepted = passed === total;
  const failed = total - passed;
  const maxExecutionTime = normalized.reduce(
    (peak, item) => Math.max(peak, item.executionTime || 0),
    0,
  );
  const memoryUsed = normalized.reduce(
    (peak, item) => Math.max(peak, item.memoryUsed || 0),
    0,
  );

  return {
    status: accepted ? "ACCEPTED" : "WRONG_ANSWER",
    accepted,
    passed,
    failed,
    total,
    executionTime: maxExecutionTime,
    memoryUsed,
    results: normalized,
  };
}

export function computeSourceHash(code) {
  return createHash("sha256").update(String(code || ""), "utf8").digest("hex");
}