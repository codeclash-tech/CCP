import assert from "node:assert/strict";
import test from "node:test";
import BattleRoom from "../src/models/BattleRoom.js";
import { getDiscoverableRooms } from "../src/controllers/battleRoomController.js";

test("discoverable rooms include only open, active rooms and safe listing fields", async (t) => {
  const createdAt = new Date("2026-12-01T10:00:00.000Z");
  let filter;
  const query = {
    select(fields) {
      this.selectedFields = fields;
      return this;
    },
    populate(path, fields) {
      this.populatedFields = [path, fields];
      return this;
    },
    sort(sortOrder) {
      this.sortOrder = sortOrder;
      return this;
    },
    limit(limit) {
      this.resultLimit = limit;
      return this;
    },
    async lean() {
      return [
        {
          _id: "room-id",
          roomCode: "ABC123",
          title: "Public battle",
          description: "An open challenge",
          createdBy: { organization: "AMUX" },
          status: "UPCOMING",
          startDate: new Date("2027-01-03T10:00:00.000Z"),
          endDate: new Date("2027-01-04T10:00:00.000Z"),
          timezone: "Asia/Kolkata",
          timeLimit: 60,
          timeLimitUnit: "minutes",
          participantCount: 2,
          maxParticipants: 100,
          teamCapacity: 3,
          questions: [{ _id: "question-1" }],
          createdAt,
          allowedEmails: ["private@example.com"],
        },
      ];
    },
  };
  t.mock.method(BattleRoom, "find", (queryFilter) => {
    filter = queryFilter;
    return query;
  });

  const response = {
    statusCode: null,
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

  await getDiscoverableRooms({}, response);

  assert.equal(response.statusCode, 200);
  assert.equal(filter.isActive, true);
  assert.equal(filter.isDeleted, false);
  assert.equal(filter.candidateAccess, "OPEN");
  assert.deepEqual(filter.status, { $ne: "CLOSED" });
  assert.equal(filter.$or.length, 3);
  assert.equal(query.resultLimit, 100);
  assert.deepEqual(response.body.rooms[0], {
    id: "room-id",
    roomCode: "ABC123",
    title: "Public battle",
    description: "An open challenge",
    organization: "AMUX",
    status: "UPCOMING",
    startDate: new Date("2027-01-03T10:00:00.000Z"),
    endDate: new Date("2027-01-04T10:00:00.000Z"),
    timezone: "Asia/Kolkata",
    timeLimit: 60,
    timeLimitUnit: "minutes",
    participantCount: 2,
    maxParticipants: 100,
    teamCapacity: 3,
    questionCount: 1,
    createdAt,
  });
  assert.equal("allowedEmails" in response.body.rooms[0], false);
});
