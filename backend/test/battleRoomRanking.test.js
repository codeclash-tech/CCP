import assert from "node:assert/strict";
import test from "node:test";
import {
  RANKED_SUBMISSION_STATUSES,
  getRoomRank,
  getRoomRunAttempts,
  getRoomSubmissionTime,
  sortRoomSubmissions,
} from "../src/services/battleRoomRanking.js";
import {
  calculateQuestionScore,
  isBattleRoomCertificateEligible,
  isBattleRoomRankedEligible,
} from "../src/services/battleRoomScoring.js";

test("calculates total room submission time", () => {
  assert.equal(
    getRoomSubmissionTime({
      questionResults: [{ timeToSolve: 12 }, { timeToSolve: 18 }],
    }),
    30,
  );
});

test("ranks room submissions by score, then by fewer Run clicks", () => {
  const submissions = [
    {
      participantName: "Slow",
      totalScore: 80,
      questionResults: [{ runAttempts: 5 }],
    },
    {
      participantName: "Fast",
      totalScore: 80,
      questionResults: [{ runAttempts: 2 }],
    },
    {
      participantName: "Same score and attempts",
      totalScore: 80,
      questionResults: [{ runAttempts: 2 }],
    },
    {
      participantName: "Higher score",
      totalScore: 90,
      questionResults: [{ runAttempts: 10 }],
    },
  ];

  assert.deepEqual(
    sortRoomSubmissions(submissions).map(({ participantName }) => participantName),
    ["Higher score", "Fast", "Same score and attempts", "Slow"],
  );
  assert.equal(
    getRoomRunAttempts({ questionResults: [{ runAttempts: 5 }] }),
    5,
  );
  assert.deepEqual(RANKED_SUBMISSION_STATUSES, [
    "COMPLETED",
    "DISQUALIFIED",
  ]);
});

test("score and Run-click ties share ranks despite other metric differences", () => {
  assert.equal(calculateQuestionScore(100, 2, 5), 40);
  const submissions = sortRoomSubmissions([
    {
      participantName: "Same result B",
      totalScore: 40,
      totalPassed: 2,
      totalFailed: 3,
      questionResults: [{ executionTime: 50, memoryUsed: 20, runAttempts: 2 }],
    },
    {
      participantName: "Same result A",
      totalScore: 40,
      totalPassed: 5,
      totalFailed: 0,
      questionResults: [{ executionTime: 500, memoryUsed: 200, runAttempts: 2 }],
    },
  ]);
  assert.deepEqual(
    submissions.map((submission, index) => getRoomRank(submissions, index)),
    [1, 1],
  );
});

test("battle certificates are sent to every completed participant, including participation-only results", () => {
  const result = { status: "COMPLETED", totalPassed: 1, totalFailed: 4 };
  assert.equal(isBattleRoomCertificateEligible(result, 5), true);
  assert.equal(isBattleRoomRankedEligible(result, 5), true);
  assert.equal(
    isBattleRoomCertificateEligible(
      { ...result, totalPassed: 0, totalFailed: 0 },
      5,
    ),
    true,
  );
  assert.equal(isBattleRoomCertificateEligible(result, 6), true);
  assert.equal(
    isBattleRoomCertificateEligible({ ...result, status: "DISQUALIFIED" }, 5),
    false,
  );
  assert.equal(
    isBattleRoomRankedEligible({ ...result, totalPassed: 5, totalFailed: 0 }, 5),
    true,
  );
  assert.equal(
    isBattleRoomRankedEligible({ ...result, totalPassed: 5, totalFailed: 1 }, 5),
    false,
  );
  assert.equal(
    isBattleRoomCertificateEligible(
      { ...result, totalPassed: 2, totalFailed: 4 },
      5,
    ),
    true,
  );
  assert.equal(
    isBattleRoomCertificateEligible(
      { ...result, totalPassed: -1, totalFailed: 6 },
      5,
    ),
    true,
  );
  assert.equal(isBattleRoomCertificateEligible({ status: "PENDING" }, 5), false);
});
