import cron from "node-cron";
import Organization from "../models/Organization.js";
import BattleRoom from "../models/BattleRoom.js";
import BattleRoomSubmission from "../models/BattleRoomSubmission.js";
import AssessmentIntegritySession from "../models/AssessmentIntegritySession.js";
import LearningModule from "../models/LearningModule.js";
import Nonce from "../models/Nonce.js";
import User from "../models/User.js";
import WeeklyCycle from "../models/WeeklyCycle.js";
import {
  finalizeWeeklyCycle,
  freezeWeeklyRoster,
  ensureCurrentGlobalCycle,
  startWeeklyVerificationWorker,
} from "./weeklyAssessmentService.js";
import {
  closeBattleRoomAndNotify,
  retryPendingBattleRoomCreatorReports,
} from "./battleRoomClosureService.js";
import { startBattleRoomVerificationWorker } from "./battleRoomVerificationService.js";
import { retryPendingCompletionEmails } from "./completionNotificationService.js";

export function startCleanupJobs() {
  startBattleRoomVerificationWorker();
  startWeeklyVerificationWorker();

  cron.schedule("*/5 * * * *", async () => {
    try {
      await retryPendingCompletionEmails();
    } catch (error) {
      console.error("[CleanupJob] Completion email retry failed:", error.message);
    }
    try {
      await retryPendingBattleRoomCreatorReports();
    } catch (error) {
      console.error("[CleanupJob] Battle room report email retry failed:", error.message);
    }
  });

  // Run daily at midnight to update organization metrics
  cron.schedule("0 0 * * *", async () => {
    console.log(
      "[CleanupJob] Running daily organization metrics recalibration...",
    );
    try {
      const organizations = await Organization.find({}).sort({
        bayesianScore: -1,
      });
      for (let i = 0; i < organizations.length; i++) {
        organizations[i].rank = i + 1;
        await organizations[i].save();
      }
      console.log(
        `[CleanupJob] Recalibrated ${organizations.length} organization rankings.`,
      );
    } catch (error) {
      console.error(
        "[CleanupJob] Organization recalibration failed:",
        error.message,
      );
    }
  });

  // Run every minute to finalize rooms after their configured end date.
  cron.schedule("* * * * *", async () => {
    console.log("[CleanupJob] Checking for expired battle rooms...");
    try {
      const now = new Date();
      const expiredRooms = await BattleRoom.find({
        status: { $in: ["ACTIVE", "UPCOMING"] },
        $or: [
          { endDate: { $lte: now } },
          { endDate: null, endTime: { $lte: now } },
        ],
      });

      for (const room of expiredRooms) {
        console.log(
          `[CleanupJob] Auto-closing battle room: ${room.roomCode} - ${room.title}`,
        );
        const result = await closeBattleRoomAndNotify(room._id);
        if (!result.closed) continue;

        console.log(
          `[CleanupJob] Closed battle room ${room.roomCode} with ${result.totalParticipants} submissions.`,
        );
      }
    } catch (error) {
      console.error("[CleanupJob] Battle room cleanup failed:", error.message);
    }
  });

  // Purge closed rooms only after every certificate and the creator report are delivered.
  cron.schedule("*/10 * * * * *", async () => {
    try {
      const expiredRooms = await BattleRoom.find({
        status: "CLOSED",
        "creatorReportEmail.status": "SENT",
      })
        .select("_id createdBy isDeleted")
        .limit(100)
        .lean();
      if (expiredRooms.length === 0) return;

      let deletedCount = 0;
      for (const room of expiredRooms) {
        const pendingCertificate = await BattleRoomSubmission.exists({
          roomId: room._id,
          "certificateSnapshot.completedAt": { $ne: null },
          "certificateEmail.status": { $ne: "SENT" },
        });
        if (pendingCertificate) continue;

        const roomToPurge = room.isDeleted
          ? room
          : await BattleRoom.findOneAndUpdate(
              {
                _id: room._id,
                status: "CLOSED",
                isDeleted: false,
                "creatorReportEmail.status": "SENT",
              },
              { $set: { isDeleted: true, deletedAt: new Date() } },
              { new: true },
            )
                .select("_id createdBy")
                .lean();
        if (!roomToPurge) continue;

        await Promise.all([
          BattleRoomSubmission.deleteMany({ roomId: room._id }),
          AssessmentIntegritySession.deleteMany({
            assessmentType: "BATTLE_ROOM",
            assessmentId: room._id,
          }),
          Nonce.deleteMany({
            action: "SUBMIT",
            resourceId: { $regex: `^${String(room._id)}:` },
          }),
        ]);
        const deletion = await BattleRoom.deleteOne({
          _id: room._id,
          status: "CLOSED",
          isDeleted: true,
          "creatorReportEmail.status": "SENT",
        });
        if (deletion.deletedCount !== 1) continue;
        await User.updateOne(
          {
            _id: room.createdBy,
            role: "USER",
            firstBattleCreatedAt: null,
          },
          { $set: { firstBattleCreatedAt: new Date() } },
        );
        deletedCount += 1;
      }

      if (deletedCount > 0) {
        console.log(
          `[CleanupJob] Purged ${deletedCount} battle room(s) after result delivery.`,
        );
      }
    } catch (error) {
      console.error("[CleanupJob] Closed room deletion failed:", error.message);
    }
  });

  cron.schedule("* * * * *", async () => {
    const now = new Date();
    try {
      try {
        await ensureCurrentGlobalCycle(now);
      } catch (error) {
        console.error("[WeeklyAssessment] Global cycle scheduling failed:", error.message);
      }
      const cyclesToFreeze = await WeeklyCycle.find({
        status: "SCHEDULED",
        startAt: { $lte: now },
        rosterFrozenAt: null,
      }).select("_id");
      for (const cycle of cyclesToFreeze) {
        try {
          await freezeWeeklyRoster(cycle._id);
        } catch (error) {
          console.error(`[WeeklyAssessment] Cycle ${cycle._id} roster freeze failed:`, error.message);
        }
      }
      const cyclesToFinalize = await WeeklyCycle.find({
        $or: [
          {
            status: { $in: ["ACTIVE", "FINALIZING"] },
            endAt: { $lte: now },
          },
          {
            status: "FINALIZED",
            certificatesIssuedAt: null,
          },
        ],
      }).select("_id");
      for (const cycle of cyclesToFinalize) {
        try {
          await finalizeWeeklyCycle(cycle._id, now);
        } catch (error) {
          if (error.statusCode === 409) continue;
          console.error(`[WeeklyAssessment] Cycle ${cycle._id} finalization failed:`, error.message);
        }
      }
    } catch (error) {
      console.error("[WeeklyAssessment] Lifecycle job failed:", error.message);
    }
  }, { timezone: "Asia/Kolkata" });

  cron.schedule("* * * * *", async () => {
    try {
      // Hard-delete expired STRICT_EVALUATION challenge modules so the
      // Challenges page only ever shows live challenges.
      const now = new Date();
      const result = await LearningModule.deleteMany({
        evaluationMode: "STRICT_EVALUATION",
        scheduleEndAt: { $ne: null, $lte: now },
      });
      if (result.deletedCount > 0) {
        console.log(
          `[CleanupJob] Deleted ${result.deletedCount} expired strict challenge module(s).`,
        );
      }
    } catch (error) {
      console.error("[CleanupJob] Strict module cleanup failed:", error.message);
    }
  }, { timezone: "Asia/Kolkata" });

  console.log("[CleanupJob] Scheduled cleanup jobs started.");
}
