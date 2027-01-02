import { getResendClient } from "./resendClient.js";
import { sanitizeEmail } from "./emailDispatchService.js";

export async function sendChallengeCompletionEmail({
  email,
  userName,
  challengeName,
  challengeType,
  certificatePdf,
  certificateFilename = "COGNICLASH-certificate.pdf",
  certificateRank = null,
}) {
  const recipient = sanitizeEmail(email);
  if (!recipient) {
    return { success: false, error: "A valid participant email is required." };
  }
  if (
    typeof challengeName !== "string" ||
    !challengeName.trim() ||
    ![
      "DAILY_CHALLENGE",
      "DAILY_CHALLENGE_RANK",
      "BATTLE_ROOM",
      "LEARNING_MODULE",
      "LEARNING_COURSE",
    ].includes(challengeType)
  ) {
    return { success: false, error: "A valid completed challenge is required." };
  }
  if (!Buffer.isBuffer(certificatePdf) || certificatePdf.length === 0) {
    return { success: false, error: "A certificate PDF is required." };
  }

  const safeName = escapeHtml(userName || "there");
  const safeChallengeName = escapeHtml(challengeName.trim());
  const communityMessage =
    "Organisations, startups, and companies can host coding events on Cogniclash—we provide the platform. " +
    "Institutions can also use daily coding challenges to support placement preparation.\n\n" +
    "Explore https://amux.in\n\n" +
    "Sharing your certificate on LinkedIn or elsewhere? Feel free to mention Cogniclash at amux.in. " +
    "We would love to celebrate with you!";
  const completionLabel =
    challengeType === "LEARNING_COURSE"
      ? "Course Completion"
      : challengeType === "LEARNING_MODULE"
      ? "Learning Module"
      : challengeType === "BATTLE_ROOM"
      ? "Battle Room"
      : challengeType === "DAILY_CHALLENGE_RANK"
        ? `Daily Challenge Rank #${Number(certificateRank) || ""}`
        : "Daily Challenge";
  const subject =
    challengeType === "LEARNING_MODULE" || challengeType === "LEARNING_COURSE"
      ? `Your ${completionLabel} Certificate`
    : challengeType === "DAILY_CHALLENGE_RANK"
    ? `Your ${completionLabel} Certificate`
    : `${completionLabel} completed`;

  try {
    const { resend, from } = getResendClient();
    const { data, error } = await resend.emails.send({
      from,
      to: [recipient],
      subject,
      text:
        `Congratulations, ${userName || "there"}!\n\n` +
        `You successfully completed ${challengeName.trim()}.\n\n` +
        "Your certificate is attached as a PDF.\n\n" +
        "Thank you for taking part in COGNICLASH.\n\n" +
        communityMessage,
      html: `<!doctype html>
<html lang="en">
  <head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"></head>
  <body style="margin:0;padding:28px 12px;background:#0b1220;font-family:Arial,Helvetica,sans-serif;color:#eaf2ff;">
    <main style="max-width:520px;margin:0 auto;padding:32px 28px;border:1px solid #233957;border-radius:14px;background:#111d2d;">
      <p style="margin:0 0 18px;color:#60a5fa;font-size:12px;font-weight:700;letter-spacing:2px;">COGNICLASH</p>
      <h1 style="margin:0 0 14px;font-size:25px;line-height:1.3;">Well done, ${safeName}!</h1>
      <p style="margin:0;color:#aebed2;font-size:15px;line-height:1.7;">You successfully completed <strong style="color:#fff;">${safeChallengeName}</strong>.</p>
      <p style="margin:18px 0 0;color:#aebed2;font-size:14px;line-height:1.6;">Your certificate is attached as a PDF.</p>
      <p style="margin:22px 0 0;color:#8498b2;font-size:13px;line-height:1.6;">Thank you for taking part in COGNICLASH.</p>
      <section style="margin-top:24px;padding-top:20px;border-top:1px solid #233957;">
        <h2 style="margin:0 0 10px;color:#eaf2ff;font-size:15px;line-height:1.4;">Know a team that could use coding challenges?</h2>
        <ul style="margin:0;padding-left:20px;color:#aebed2;font-size:13px;line-height:1.7;">
          <li>Organisations, startups, and companies can host coding events on Cogniclash—we provide the platform.</li>
          <li>Institutions can use daily coding challenges to support placement preparation.</li>
        </ul>
        <p style="margin:14px 0 0;color:#aebed2;font-size:13px;line-height:1.6;">Explore <a href="https://amux.in" style="color:#7dd3fc;font-weight:700;text-decoration:none;">amux.in</a>.</p>
        <p style="margin:12px 0 0;color:#8498b2;font-size:12px;line-height:1.6;">Sharing your certificate on LinkedIn or elsewhere? Feel free to mention Cogniclash at amux.in—we would love to celebrate with you!</p>
      </section>
    </main>
  </body>
</html>`,
      attachments: [{
        filename: certificateFilename,
        content: certificatePdf.toString("base64"),
        contentType: "application/pdf",
      }],
    });

    if (error) {
      console.error("[EmailService] Completion email send failed:", error);
      return { success: false, error: error.message || "Email delivery failed." };
    }

    console.info(`[EmailService] Completion email sent (id=${data?.id || "unknown"}).`);
    return { success: true, messageId: data?.id };
  } catch (error) {
    console.error("[EmailService] Completion email delivery failed:", error);
    return { success: false, error: error.message || "Email delivery failed." };
  }
}

export async function sendBattleRoomResultsEmail({
  email,
  creatorName,
  challengeName,
  workbook,
  filename,
}) {
  const recipient = sanitizeEmail(email);
  if (!recipient) {
    return { success: false, error: "A valid creator email is required." };
  }
  if (typeof challengeName !== "string" || !challengeName.trim()) {
    return { success: false, error: "A valid battle room title is required." };
  }
  if (!Buffer.isBuffer(workbook) && !ArrayBuffer.isView(workbook)) {
    return { success: false, error: "A results workbook is required." };
  }
  const workbookBuffer = Buffer.from(workbook);
  if (workbookBuffer.length === 0) {
    return { success: false, error: "A results workbook is required." };
  }

  const safeName = escapeHtml(creatorName || "there");
  const safeChallengeName = escapeHtml(challengeName.trim());
  try {
    const { resend, from } = getResendClient();
    const { data, error } = await resend.emails.send({
      from,
      to: [recipient],
      subject: `Battle results: ${challengeName.trim()}`,
      text:
        `Hello ${creatorName || "there"},\n\n` +
        `The results for ${challengeName.trim()} are attached as an Excel workbook.\n\n` +
        "Thank you for using Cogniclash.",
      html: `<!doctype html>
<html lang="en">
  <head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"></head>
  <body style="margin:0;padding:28px 12px;background:#0b1220;font-family:Arial,Helvetica,sans-serif;color:#eaf2ff;">
    <main style="max-width:520px;margin:0 auto;padding:32px 28px;border:1px solid #233957;border-radius:14px;background:#111d2d;">
      <p style="margin:0 0 18px;color:#60a5fa;font-size:12px;font-weight:700;letter-spacing:2px;">COGNICLASH</p>
      <h1 style="margin:0 0 14px;font-size:23px;line-height:1.3;">Battle results are ready, ${safeName}.</h1>
      <p style="margin:0;color:#aebed2;font-size:15px;line-height:1.7;">The participant results for <strong style="color:#fff;">${safeChallengeName}</strong> are attached as an Excel workbook.</p>
    </main>
  </body>
</html>`,
      attachments: [{
        filename,
        content: workbookBuffer.toString("base64"),
        contentType:
          "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      }],
    });

    if (error) {
      console.error("[EmailService] Battle results email send failed:", error);
      return { success: false, error: error.message || "Email delivery failed." };
    }

    console.info(`[EmailService] Battle results email sent (id=${data?.id || "unknown"}).`);
    return { success: true, messageId: data?.id };
  } catch (error) {
    console.error("[EmailService] Battle results email delivery failed:", error);
    return { success: false, error: error.message || "Email delivery failed." };
  }
}

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}
