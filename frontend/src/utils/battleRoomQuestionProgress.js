const SUBMITTED_VERIFICATION_STATUSES = new Set([
  "PENDING_VERIFICATION",
  "VERIFYING",
  "VERIFIED",
  "ERROR",
]);
const UNSUBMITTED_RESULT_STATUSES = new Set([
  "PENDING",
  "PROCESSING",
  "ERROR",
  "REJECTED",
]);

export function getBattleRoomQuestionProgressState(result, wasSeen) {
  const isSubmitted =
    SUBMITTED_VERIFICATION_STATUSES.has(result?.verificationStatus) ||
    Boolean(result?.verificationSubmittedAt) ||
    Boolean(result?.status && !UNSUBMITTED_RESULT_STATUSES.has(result.status));

  if (isSubmitted) return "submitted";
  return wasSeen ? "seen" : "unseen";
}
