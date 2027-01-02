import BattleRoom from "../models/BattleRoom.js";
import BattleRoomSubmission from "../models/BattleRoomSubmission.js";
import { countRoomTestCases } from "./battleRoomScoring.js";
import {
  getRoomRank,
  sortRoomSubmissions,
} from "./battleRoomRanking.js";

export async function getBattleRoomLeaderboard(roomCode, userId) {
  const room = await BattleRoom.findOne({
    roomCode: String(roomCode || "").toUpperCase(),
    isActive: true,
    isDeleted: false,
  });
  if (!room) {
    const error = new Error("Battle room not found.");
    error.status = 404;
    throw error;
  }

  const isCreator = String(room.createdBy) === String(userId);
  if (
    !isCreator &&
    !(await BattleRoomSubmission.exists({ roomId: room._id, userId }))
  ) {
    const error = new Error("Join this battle to view its leaderboard.");
    error.status = 403;
    throw error;
  }

  const submissions = await BattleRoomSubmission.find({ roomId: room._id })
    .populate("userId", "name organization")
    .lean();
  sortRoomSubmissions(submissions);
  const totalTestCases = countRoomTestCases(room.questions);
  const leaderboard = submissions.map((submission, index) => {
    const user = submission.userId || {};
    return {
      rank: getRoomRank(submissions, index),
      userId: user._id || submission.userId,
      name: submission.participantName || user.name || "Participant",
      teamName: submission.teamName || "",
      teammateNames: submission.teammateNames || [],
      totalScore: Number(submission.totalScore) || 0,
      solvedCount: (submission.questionResults || []).filter(
        (result) => result.status === "ACCEPTED",
      ).length,
      totalPassed: Number(submission.totalPassed) || 0,
      totalFailed: Number(submission.totalFailed) || 0,
      totalQuestions: submission.totalQuestions || room.questions.length,
      totalTestCases,
      status: submission.status,
      submittedAt: submission.submittedAt,
      ...(isCreator
        ? {
            participantEmail: submission.participantEmail || "",
            organization:
              submission.participantOrganization || user.organization || "",
            joinedAt: submission.createdAt || submission.startTime || null,
          }
        : {}),
      attemptsByQuestion: room.questions.map((question) => {
        const result = (submission.questionResults || []).find(
          (entry) => String(entry.questionId) === String(question._id),
        );
        const runAttempts = Number(result?.runAttempts) || 0;
        const submitAttempts = Number(result?.submitAttempts) || 0;
        return {
          questionId: String(question._id),
          questionTitle: question.title,
          attempts: Math.max(runAttempts, submitAttempts),
          runAttempts,
          submitAttempts,
        };
      }),
      isCurrentUser: String(user._id || submission.userId) === String(userId),
    };
  });
  const roomJson = room.toLeaderboardJSON();
  return {
    room: roomJson,
    leaderboard,
    isCreator,
    isActive: roomJson.status === "ACTIVE",
    hasEnded: roomJson.status === "CLOSED",
  };
}
