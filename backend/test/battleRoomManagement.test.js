import assert from "node:assert/strict";
import test from "node:test";
import BattleRoom from "../src/models/BattleRoom.js";
import battleRoomRoutes from "../src/routes/battleRoomRoutes.js";
import {
  getRoomForEdit,
  getRoomJoinInfo,
  getRoomParticipants,
  joinRoom,
  updateRoomAllowlist,
} from "../src/controllers/battleRoomController.js";

function responseRecorder() {
  return {
    statusCode: 200,
    body: null,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(body) {
      this.body = body;
      return this;
    },
  };
}

async function withRoomQueryMock(room, run) {
  const originalFindOne = BattleRoom.findOne;
  BattleRoom.findOne = () => ({ select: async () => room });
  try {
    await run();
  } finally {
    BattleRoom.findOne = originalFindOne;
  }
}

test("another creator cannot read a saved room's edit payload", async () => {
  const res = responseRecorder();
  await withRoomQueryMock(
    { createdBy: "creator-b", toEditJSON() { throw new Error("must not serialize"); } },
    async () => {
      await getRoomForEdit({ params: { roomCode: "ABCDE2" }, userId: "creator-a" }, res);
    },
  );
  assert.equal(res.statusCode, 403);
});

test("another creator cannot read private participant and allowlist data", async () => {
  const res = responseRecorder();
  await withRoomQueryMock(
    { createdBy: "creator-b" },
    async () => {
      await getRoomParticipants({ params: { roomCode: "ABCDE2" }, userId: "creator-a" }, res);
    },
  );
  assert.equal(res.statusCode, 403);
});

test("another creator cannot modify a room's candidate allowlist", async () => {
  const res = responseRecorder();
  await withRoomQueryMock(
    { createdBy: "creator-b" },
    async () => {
      await updateRoomAllowlist(
        {
          params: { roomCode: "ABCDE2" },
          userId: "creator-a",
          body: { candidateAccess: "OPEN", allowedEmails: [] },
        },
        res,
      );
    },
  );
  assert.equal(res.statusCode, 403);
});

test("room join details expose only the team size and room schedule", async () => {
  const res = responseRecorder();
  await withRoomQueryMock(
    {
      roomCode: "ABCDE2",
      title: "Algorithms",
      teamCapacity: 3,
      proctoring: { fullscreen: false },
      startTime: new Date("2027-01-02T03:00:00.000Z"),
      endTime: new Date("2027-01-02T04:00:00.000Z"),
      timezone: "UTC",
      computeCurrentStatus: () => "ACTIVE",
    },
    async () => {
      await getRoomJoinInfo({ params: { roomCode: "ABCDE2" } }, res);
    },
  );
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.room.teamCapacity, 3);
  assert.equal(res.body.room.status, "ACTIVE");
  assert.equal("questions" in res.body.room, false);
  assert.equal("expectedOutput" in res.body.room, false);
});

test("room join accepts any team roster up to the creator's maximum", async () => {
  const room = {
    roomCode: "ABCDE2",
    teamCapacity: 4,
    status: "CLOSED",
  };
  await withRoomQueryMock(room, async () => {
    for (const teammateNames of [[], ["Alex"], ["Alex", "Sam"], ["Alex", "Sam", "Jo"]]) {
      const res = responseRecorder();
      await joinRoom(
        {
          body: {
            roomCode: "ABCDE2",
            nickname: "Coder",
            teamName: "Team A",
            teammateNames,
          },
          userId: "candidate-id",
          tokenPayload: {},
          user: {
            name: "Candidate",
            email: "candidate@example.com",
            isVerified: true,
          },
        },
        res,
      );
      assert.equal(res.statusCode, 400);
      assert.equal(res.body.error, "This battle has already ended.");
    }

    const tooManyNames = responseRecorder();
    await joinRoom(
      {
        body: {
          roomCode: "ABCDE2",
          nickname: "Coder",
          teamName: "Team A",
          teammateNames: ["Alex", "Sam", "Jo", "Pat"],
        },
        userId: "candidate-id",
        tokenPayload: {},
        user: {
          name: "Candidate",
          email: "candidate@example.com",
          isVerified: true,
        },
      },
      tooManyNames,
    );
    assert.equal(tooManyNames.statusCode, 400);
    assert.equal(
      tooManyNames.body.error,
      "This room allows up to 3 teammate name(s).",
    );
  });

  await withRoomQueryMock(
    { roomCode: "ABCDE2", teamCapacity: 1, status: "CLOSED" },
    async () => {
      const individual = responseRecorder();
      await joinRoom(
        {
          body: { roomCode: "ABCDE2", nickname: "Solo" },
          userId: "candidate-id",
          tokenPayload: {},
          user: {
            name: "Candidate",
            email: "candidate@example.com",
            isVerified: true,
          },
        },
        individual,
      );
      assert.equal(individual.statusCode, 400);
      assert.equal(individual.body.error, "This battle has already ended.");
    },
  );

  await withRoomQueryMock(
    { roomCode: "ABCDE2", teamCapacity: 4, status: "CLOSED" },
    async () => {
      const missingTeamName = responseRecorder();
      await joinRoom(
        {
          body: { roomCode: "ABCDE2", nickname: "Coder", teammateNames: [] },
          userId: "candidate-id",
          tokenPayload: {},
          user: {
            name: "Candidate",
            email: "candidate@example.com",
            isVerified: true,
          },
        },
        missingTeamName,
      );
      assert.equal(missingTeamName.statusCode, 400);
      assert.match(missingTeamName.body.error, /team name/i);
    },
  );
});

test("saved room management APIs require authentication and enforce room ownership in handlers", () => {
  for (const [method, path] of [
    ["get", "/:roomCode/edit"],
    ["get", "/:roomCode/join-info"],
    ["put", "/:roomCode"],
    ["get", "/:roomCode/participants"],
    ["put", "/:roomCode/allowlist"],
  ]) {
    const layer = battleRoomRoutes.stack.find(
      (item) => item.route?.path === path && item.route.methods[method],
    );
    assert.ok(layer, `missing ${method.toUpperCase()} ${path}`);
    assert.equal(layer.route.stack[0].name, "authenticate");
    assert.equal(layer.route.stack.length, 2);
    assert.notEqual(layer.route.stack[1].name, "requireVerifiedCreator");
  }
});
