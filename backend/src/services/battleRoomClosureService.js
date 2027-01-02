import BattleRoom from "../models/BattleRoom.js";
import BattleRoomSubmission from "../models/BattleRoomSubmission.js";
import User from "../models/User.js";
import { refreshBattleRoomCertificateSnapshots } from "./battleRoomCertificateSnapshotService.js";
import {
  dispatchBattleRoomCompletionEmail,
  dispatchBattleRoomCompletionEmails,
} from "./completionNotificationService.js";
import {
  buildRoomResultsWorkbook,
  getRoomReportData,
} from "./reportService.js";
import { sendBattleRoomResultsEmail } from "./emailService.js";

const STALE_REPORT_DELIVERY_MS = 10 * 60 * 1000;
const RETRY_REPORT_DELIVERY_MS = 5 * 60 * 1000;

async function finalizePendingSubmissions(room) {
  const pendingSubmissions = await BattleRoomSubmission.find({
    roomId: room._id,
    status: "PENDING",
  }).lean();

  for (const submission of pendingSubmissions) {
    const submittedAt = new Date();
    const totalTime = Math.max(
      1,
      Math.floor((submittedAt - new Date(submission.startTime)) / 1000),
    );
    await BattleRoomSubmission.updateOne(
      { _id: submission._id, status: "PENDING" },
      {
        $set: {
          status: "COMPLETED",
          submittedAt,
          "codingBehavior.timePerQuestion":
            submission.totalQuestions > 0
              ? totalTime / submission.totalQuestions
              : 0,
          "codingBehavior.editFrequency":
            (submission.codingBehavior?.totalEdits || 0) > 0
              ? (submission.codingBehavior.totalEdits || 0) /
                (totalTime / 60)
              : 0,
          "codingBehavior.completedEarly": false,
        },
      },
    );
  }
}

/**
 * Closes a room, finalizes participant rankings, and emails certificates.
 */
export async function closeBattleRoomAndNotify(roomId) {
  const attemptedAt = new Date();
  const room = await BattleRoom.findOneAndUpdate(
    {
      _id: roomId,
      status: { $in: ["ACTIVE", "UPCOMING"] },
      resultEmailsAttemptedAt: null,
    },
    {
      $set: {
        status: "CLOSED",
        resultEmailsAttemptedAt: attemptedAt,
        closedAt: attemptedAt,
      },
    },
    { new: true },
  );

  if (!room) {
    return {
      closed: false,
      emailsSent: 0,
      emailFailures: 0,
      emailsSkipped: 0,
      totalParticipants: 0,
    };
  }

  await finalizePendingSubmissions(room);
  const totalParticipants = await refreshBattleRoomCertificateSnapshots(room);
  const [delivery, creatorReport] = await Promise.all([
    dispatchBattleRoomCompletionEmails(room._id),
    dispatchBattleRoomCreatorReportEmail(room._id),
  ]);
  await BattleRoom.updateOne(
    { _id: room._id },
    {
      $set: {
        resultEmailsCompletedAt:
          delivery.emailFailures === 0 ? new Date() : null,
      },
    },
  );

  return {
    closed: true,
    emailsSent: delivery.emailsSent,
    emailFailures: delivery.emailFailures,
    emailsSkipped: Math.max(0, totalParticipants - delivery.totalParticipants),
    totalParticipants,
    creatorReportEmailSent: creatorReport.sent,
    creatorReportEmailFailure: !creatorReport.sent,
  };
}

export async function dispatchBattleRoomCreatorReportEmail(roomId) {
  const attemptedAt = new Date();
  const retryBefore = new Date(attemptedAt.getTime() - RETRY_REPORT_DELIVERY_MS);
  const staleBefore = new Date(attemptedAt.getTime() - STALE_REPORT_DELIVERY_MS);
  const claimedRoom = await BattleRoom.findOneAndUpdate(
    {
      _id: roomId,
      status: "CLOSED",
      $or: [
        { "creatorReportEmail.status": { $in: ["PENDING", null] } },
        {
          "creatorReportEmail.status": "FAILED",
          "creatorReportEmail.attemptedAt": { $lte: retryBefore },
        },
        {
          "creatorReportEmail.status": "SENDING",
          "creatorReportEmail.attemptedAt": { $lte: staleBefore },
        },
      ],
    },
    {
      $set: {
        "creatorReportEmail.status": "SENDING",
        "creatorReportEmail.attemptedAt": attemptedAt,
        "creatorReportEmail.error": "",
      },
      $inc: { "creatorReportEmail.attempts": 1 },
    },
    { new: true },
  ).lean();

  if (!claimedRoom) {
    const currentRoom = await BattleRoom.findById(roomId)
      .select("creatorReportEmail.status")
      .lean();
    return {
      sent: currentRoom?.creatorReportEmail?.status === "SENT",
      attempted: false,
    };
  }

  let delivery;
  try {
    const [creator, report] = await Promise.all([
      User.findById(claimedRoom.createdBy).select("name email").lean(),
      getRoomReportData(claimedRoom.roomCode, claimedRoom.createdBy),
    ]);
    if (!creator?.email) {
      throw new Error("The battle room creator email is unavailable.");
    }
    const workbook = await buildRoomResultsWorkbook(report.room, report.participants);
    delivery = await sendBattleRoomResultsEmail({
      email: creator.email,
      creatorName: creator.name,
      challengeName: report.room.title,
      workbook,
      filename: `room-results-${claimedRoom.roomCode}.xlsx`,
    });
  } catch (error) {
    delivery = { success: false, error: error.message || String(error) };
  }

  const update = delivery.success
    ? {
        "creatorReportEmail.status": "SENT",
        "creatorReportEmail.sentAt": new Date(),
        "creatorReportEmail.error": "",
      }
    : {
        "creatorReportEmail.status": "FAILED",
        "creatorReportEmail.error": String(
          delivery.error || "Email delivery failed.",
        ).slice(0, 500),
      };
  await BattleRoom.updateOne(
    {
      _id: roomId,
      status: "CLOSED",
      "creatorReportEmail.status": "SENDING",
      "creatorReportEmail.attemptedAt": attemptedAt,
    },
    { $set: update },
  );

  if (!delivery.success) {
    console.error("[BattleRoomReport] Creator report delivery failed.", {
      roomId: String(roomId),
      error: delivery.error,
    });
  }
  return { sent: Boolean(delivery.success), attempted: true };
}

export async function retryPendingBattleRoomCreatorReports() {
  const pendingRooms = await BattleRoom.find({
    status: "CLOSED",
    "creatorReportEmail.status": { $in: ["PENDING", "FAILED", "SENDING", null] },
  })
    .select("_id")
    .sort({ "creatorReportEmail.attemptedAt": 1 })
    .limit(100)
    .lean();
  return Promise.all(
    pendingRooms.map(({ _id }) => dispatchBattleRoomCreatorReportEmail(_id)),
  );
}

export async function retryBattleRoomResultDelivery(roomId) {
  const room = await BattleRoom.findOne({ _id: roomId, status: "CLOSED" }).select("_id");
  if (!room) {
    return {
      retried: false,
      emailsSent: 0,
      emailFailures: 0,
      emailsSkipped: 0,
      totalParticipants: 0,
    };
  }

  const pending = await BattleRoomSubmission.find({
    roomId: room._id,
    status: "COMPLETED",
    "certificateEmail.eligible": true,
    "certificateEmail.status": "FAILED",
    "certificateSnapshot.completedAt": { $ne: null },
  })
    .select("_id")
    .limit(100)
    .lean();
  const [results, creatorReport] = await Promise.all([
    Promise.all(
      pending.map(({ _id }) =>
        dispatchBattleRoomCompletionEmail(_id, { force: true }),
      ),
    ),
    dispatchBattleRoomCreatorReportEmail(roomId),
  ]);
  return {
    retried: true,
    emailsSent: results.filter(Boolean).length,
    emailFailures: results.filter((success) => !success).length,
    emailsSkipped: 0,
    totalParticipants: pending.length,
    creatorReportEmailSent: creatorReport.sent,
    creatorReportEmailFailure: !creatorReport.sent,
  };
}
