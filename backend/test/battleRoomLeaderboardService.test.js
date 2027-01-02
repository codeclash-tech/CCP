import assert from "node:assert/strict";
import test from "node:test";
import BattleRoom from "../src/models/BattleRoom.js";
import BattleRoomSubmission from "../src/models/BattleRoomSubmission.js";
import { getBattleRoomLeaderboard } from "../src/services/battleRoomLeaderboardService.js";

test("leaderboard includes nicknames, roster, solved count and combined per-question attempts", async () => {
  const originalFindOne = BattleRoom.findOne;
  const originalExists = BattleRoomSubmission.exists;
  const originalFind = BattleRoomSubmission.find;
  const room = {
    _id: "room-id",
    createdBy: "creator-id",
    questions: [
      { _id: "question-1", title: "First", testCases: [{}, {}] },
      { _id: "question-2", title: "Second", testCases: [{}] },
    ],
    toLeaderboardJSON: () => ({ questionCount: 2 }),
  };
  BattleRoom.findOne = async () => room;
  BattleRoomSubmission.exists = async () => ({ _id: "submission-id" });
  BattleRoomSubmission.find = () => ({
    populate() {
      return {
        lean: async () => [
          {
            _id: "submission-id",
            userId: { _id: "participant-id", name: "Account name" },
            participantName: "Code nickname",
            teamName: "Team Alpha",
            participantEmail: "candidate@example.com",
            participantOrganization: "Cogniclash Academy",
            createdAt: new Date("2026-04-01T10:00:00.000Z"),
            teammateNames: ["Teammate"],
            totalScore: 50,
            totalPassed: 2,
            totalFailed: 0,
            totalQuestions: 2,
            status: "PROCESSING",
            questionResults: [
              {
                questionId: "question-1",
                status: "ACCEPTED",
                runAttempts: 3,
                submitAttempts: 1,
              },
              {
                questionId: "question-2",
                status: "PENDING",
                runAttempts: 0,
                submitAttempts: 1,
              },
            ],
          },
        ],
      };
    },
  });

  try {
    const data = await getBattleRoomLeaderboard("abc123", "participant-id");
    assert.equal(data.leaderboard[0].name, "Code nickname");
    assert.equal(data.leaderboard[0].teamName, "Team Alpha");
    assert.deepEqual(data.leaderboard[0].teammateNames, ["Teammate"]);
    assert.equal("participantEmail" in data.leaderboard[0], false);
    assert.equal(data.leaderboard[0].solvedCount, 1);
    assert.deepEqual(
      data.leaderboard[0].attemptsByQuestion.map(({ attempts }) => attempts),
      [3, 1],
    );
    assert.equal(data.leaderboard[0].isCurrentUser, true);

    const creatorData = await getBattleRoomLeaderboard("abc123", "creator-id");
    assert.equal(creatorData.leaderboard[0].participantEmail, "candidate@example.com");
    assert.equal(creatorData.leaderboard[0].organization, "Cogniclash Academy");
    assert.equal(
      creatorData.leaderboard[0].joinedAt.toISOString(),
      "2026-04-01T10:00:00.000Z",
    );
  } finally {
    BattleRoom.findOne = originalFindOne;
    BattleRoomSubmission.exists = originalExists;
    BattleRoomSubmission.find = originalFind;
  }
});
