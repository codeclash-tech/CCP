import assert from "node:assert/strict";
import test from "node:test";
import { getBattleRoomQuestionProgressState } from "../src/utils/battleRoomQuestionProgress.js";

test("marks pending, verified, and failed verification attempts as submitted", () => {
  for (const verificationStatus of [
    "PENDING_VERIFICATION",
    "VERIFYING",
    "VERIFIED",
    "ERROR",
  ]) {
    assert.equal(
      getBattleRoomQuestionProgressState({ verificationStatus }, false),
      "submitted",
    );
  }
});

test("distinguishes seen and unseen questions without a submission", () => {
  assert.equal(getBattleRoomQuestionProgressState(null, true), "seen");
  assert.equal(getBattleRoomQuestionProgressState(null, false), "unseen");
  assert.equal(
    getBattleRoomQuestionProgressState({ status: "REJECTED" }, true),
    "seen",
  );
});
