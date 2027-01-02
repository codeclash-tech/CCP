import express from "express";
import compression from "compression";
import morgan from "morgan";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { connectDB, getConnectionStatus } from "./config/db.js";
import config from "./config/env.js";
import { startCleanupJobs } from "./services/cleanupJob.js";
import { initializeSuperAdmin } from "./services/superAdminBootstrapService.js";
import {
  securityMiddleware,
  sanitizeInput,
  errorHandler,
} from "./middleware/security.js";
import { requestIdMiddleware } from "./middleware/requestId.js";
import { executionPerformanceMiddleware } from "./utils/executionPerformance.js";
import authRoutes from "./routes/authRoutes.js";
import challengeRoutes from "./routes/challengeRoutes.js";
import executeRoutes from "./routes/executeRoutes.js";
import submissionRoutes from "./routes/submissionRoutes.js";
import leaderboardRoutes from "./routes/leaderboardRoutes.js";
import analyticsRoutes from "./routes/analyticsRoutes.js";
import battleRoomRoutes from "./routes/battleRoomRoutes.js";
import creatorVerificationRoutes from "./routes/creatorVerificationRoutes.js";
import platformRoutes from "./routes/platformRoutes.js";
import weeklyAssessmentRoutes from "./routes/weeklyAssessmentRoutes.js";
import assessmentIntegrityRoutes from "./routes/assessmentIntegrityRoutes.js";
import learningRoutes from "./routes/learningRoutes.js";
import licenseRoutes from "./routes/licenseRoutes.js";
import learningStrictRoutes from "./routes/learningStrictRoutes.js";
import { initializeEligibilityHistory } from "./services/weeklyAssessmentService.js";
import { checkLicenseExpiry } from "./services/licenseExpiryService.js";
import { attachBattleRoomLeaderboardSocket } from "./services/battleRoomLeaderboardSocket.js";

const app = express();
app.set("trust proxy", 1);
const PORT = config.PORT || 5000;

// Request ID middleware - must be first
app.use(requestIdMiddleware);
app.use(executionPerformanceMiddleware);

// Request logging
app.use(morgan(config.LOG_LEVEL || "dev"));

// Gzip/deflate responses for bandwidth efficiency under load.
app.use(
  compression({
    threshold: 1024,
    filter: (req, res) => {
      if (req.headers["x-no-compression"]) return false;
      return compression.filter(req, res);
    },
  }),
);

// Security middleware (Helmet, CORS, Rate Limiting)
securityMiddleware(app);

// Body parsing with size limits
app.use(express.json({
  limit: "1mb",
  verify: (req, _res, buffer) => {
    if (req.originalUrl.startsWith("/api/learning/payments/webhook")) {
      req.rawBody = Buffer.from(buffer);
    }
  },
}));
app.use(express.urlencoded({ extended: true, limit: "1mb" }));

// Input sanitization
app.use(sanitizeInput);

// Health check (no auth required)
app.get("/api/health", (req, res) => {
  const databaseReady = getConnectionStatus();
  const status = databaseReady ? "healthy" : "degraded";
  res.status(databaseReady ? 200 : 503).json({
    status,
    dependencies: { database: databaseReady ? "connected" : "disconnected" },
    timestamp: new Date().toISOString(),
    uptime: process.uptime(),
    requestId: req.requestId,
    version: "2.0.0",
  });
});

// API Routes
app.use("/api/auth", authRoutes);
app.use("/api/challenges", challengeRoutes);
app.use("/api/execute", executeRoutes);
app.use("/api/submissions", submissionRoutes);
app.use("/api/leaderboard", leaderboardRoutes);
app.use("/api/analytics", analyticsRoutes);
app.use("/api/battle-rooms", battleRoomRoutes);
app.use("/api/creator-verification", creatorVerificationRoutes);
app.use("/api/platform", platformRoutes);
app.use("/api/weekly-assessments", weeklyAssessmentRoutes);
app.use("/api/assessment-integrity", assessmentIntegrityRoutes);
app.use("/api/learning", learningRoutes);
app.use("/api/learning-strict", learningStrictRoutes);
app.use("/api/licenses", licenseRoutes);

// 404 handler
app.use((req, res) => {
  res.status(404).json({
    error: "Not found",
    path: req.path,
    requestId: req.requestId,
  });
});

// Error handler (must be last)
app.use(errorHandler);

export async function start() {
  const dbConnected = await connectDB();
  if (!dbConnected) {
    throw new Error(
      "Database connection is required before the API can start.",
    );
  }
  await initializeSuperAdmin();
  await initializeEligibilityHistory();
  startCleanupJobs();
  checkLicenseExpiry().catch((error) =>
    console.error("[LicenseExpiry] initial check failed:", error.message),
  );
  setInterval(
    () =>
      checkLicenseExpiry().catch((error) =>
        console.error("[LicenseExpiry] check failed:", error.message),
      ),
    60 * 60 * 1000,
  );

  const server = app.listen(PORT, () => {
    console.log(`Server running on port ${PORT}`);
    console.log(`Health check: http://localhost:${PORT}/api/health`);
    console.log(`Environment: ${config.NODE_ENV}`);
  });
  const closeLeaderboardSocket = attachBattleRoomLeaderboardSocket(server);

  // Keep-alive tuning: keep idle sockets around for reuse so bursts of
  // requests from 100+ concurrent participants reuse connections instead of
  // repeatedly re-handshaking and exhausting file descriptors.
  server.keepAliveTimeout = 65_000;
  server.headersTimeout = 66_000;
  server.maxHeadersCount = 64;
  // Reject excessively slow / oversized request bodies earlier.
  server.requestTimeout = 120_000;

  // Never let a stray rejection crash the whole process for everyone.
  process.on("unhandledRejection", (reason) => {
    console.error("[Process] Unhandled rejection:", reason);
  });
  process.on("uncaughtException", (error) => {
    console.error("[Process] Uncaught exception:", error);
  });

  // Graceful shutdown so in-flight requests finish cleanly on deploys/restarts.
  const shutdown = (signal) => {
    console.log(`[Process] ${signal} received; shutting down gracefully.`);
    closeLeaderboardSocket();
    server.close(() => process.exit(0));
    // Force-exit if connections hang.
    setTimeout(() => process.exit(1), 10_000).unref();
  };
  process.on("SIGTERM", () => shutdown("SIGTERM"));
  process.on("SIGINT", () => shutdown("SIGINT"));
}

if (
  process.argv[1] &&
  fileURLToPath(import.meta.url) === resolve(process.argv[1])
) {
  start().catch((err) => {
    console.error("Failed to start server:", err);
    process.exit(1);
  });
}

export default app;
