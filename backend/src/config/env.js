import dotenv from "dotenv";
import { existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const backendEnvPath = resolve(dirname(fileURLToPath(import.meta.url)), "../../.env");
dotenv.config({
  path: existsSync(backendEnvPath)
    ? backendEnvPath
    : resolve(process.cwd(), ".env"),
});

const requiredVars = ["MONGODB_URI", "JWT_SECRET", "JWT_REFRESH_SECRET"];

const optionalVars = {
  PORT: "5000",
  NODE_ENV: "development",
  CLIENT_URL: "http://localhost:5173",
  API_PUBLIC_URL: "",
  RESEND_API_KEY: "",
  EMAIL_FROM: "",
  SECURE_CODE_ENGINE_URL:
    process.env.NODE_ENV === "production"
      ? "https://secure-code-engine.onrender.com/api/v1/execute"
      : "http://localhost:8080/api/v1/execute",
  SECURE_CODE_ENGINE_TIMEOUT_MS: "120000",
  RATE_LIMIT_WINDOW_MS: "900000",
  // Per-user default. Battle participants legitimately poll every few seconds
  // during a live room, so allow enough headroom to avoid throttling them.
  RATE_LIMIT_MAX: "1200",
  OTP_EXPIRY_MINUTES: "5",
  OTP_TTL_SECONDS: "300",
  OTP_MAX_ATTEMPTS: "3",
  OTP_RESEND_COOLDOWN_SECONDS: "30",
  JUDGE_CALLBACK_SECRET: "",
  LOCAL_RESULT_SIGNING_SECRET: "",
  AI_PROVIDER: "ollama",
  AI_MODEL: "llama3.1:8b",
  AI_BASE_URL: "http://localhost:11434",
  AI_API_KEY: "",
  AI_TIMEOUT_MS: "45000",
  RAZORPAY_KEY_ID: "",
  RAZORPAY_KEY_SECRET: "",
  RAZORPAY_WEBHOOK_SECRET: "",
  JWT_EXPIRY: "15m",
  JWT_REFRESH_EXPIRY: "7d",
  JWT_ISSUER: "amux-ccp",
  LOG_LEVEL: process.env.NODE_ENV === "production" ? "combined" : "dev",
  SUPER_ADMIN_EMAIL: "helloCOGNICLASH@gmail.com",
  SUPER_ADMIN_PASSWORD: "",
};

function validateEnv() {
  const missing = [];
  for (const key of requiredVars) {
    if (!process.env[key]) {
      missing.push(key);
    }
  }

  if (missing.length > 0) {
    console.error(
      `[Config] Missing required environment variables: ${missing.join(", ")}`,
    );
    if (process.env.NODE_ENV === "production") {
      process.exit(1);
    } else {
      console.warn("[Config] Running in development mode with default values.");
    }
  }

  const config = { ...process.env };
  // Strip trailing semicolons / whitespace from all config values. Semicolons
  // are frequently appended accidentally in .env files (e.g. "587;" or
  // "development;") and break numeric/boolean parsing downstream.
  for (const key of Object.keys(config)) {
    if (typeof config[key] === "string") {
      config[key] = config[key].replace(/;\s*$/, "").trim();
    }
  }
  for (const [key, defaultValue] of Object.entries(optionalVars)) {
    if (!config[key]) {
      config[key] = defaultValue;
    }
  }

  if (config.NODE_ENV === "production") {
    const productionErrors = [];
    for (const key of ["JWT_SECRET", "JWT_REFRESH_SECRET"]) {
      if (typeof config[key] !== "string" || config[key].length < 32) {
        productionErrors.push(`${key} must contain at least 32 characters`);
      }
    }
    if (config.JWT_SECRET === config.JWT_REFRESH_SECRET) {
      productionErrors.push("JWT_SECRET and JWT_REFRESH_SECRET must be different");
    }
    if (!process.env.CLIENT_URL || !/^https:\/\//i.test(config.CLIENT_URL)) {
      productionErrors.push("CLIENT_URL must be set to the HTTPS frontend origin");
    }
    for (const key of ["RESEND_API_KEY", "EMAIL_FROM"]) {
      if (!config[key]) productionErrors.push(`${key} must be configured`);
    }
    if (productionErrors.length > 0) {
      console.error(
        `[Config] Invalid production configuration: ${productionErrors.join("; ")}`,
      );
      process.exit(1);
    }
  }

  return config;
}

const config = validateEnv();

export default config;
