"use strict";

const { createHmac, randomInt, timingSafeEqual } = require("node:crypto");
const { Timestamp } = require("firebase-admin/firestore");
const { getAuth } = require("firebase-admin/auth");

const lifetime = 600000,
  cooldown = 60000,
  dayMs = 86400000;
const enabled = () => Boolean(process.env.RESEND_API_KEY?.trim() && process.env.VERIFICATION_FROM?.trim());

function emailVerification({
  db,
  secret,
  check,
  auth = getAuth,
  send = deliver,
  now = Date.now,
  isEnabled = enabled,
}) {
  const digest = (...parts) =>
    createHmac("sha256", secret)
      .update(JSON.stringify(["email-verification", ...parts]))
      .digest("hex");
  const challenge = uid => db.doc("requestLimits/verify-code-" + digest(uid));
  function requireAccount(actor) {
    check(isEnabled(), "Email codes are unavailable. Use a verification link.", 409);
    check(actor?.verifiedEmail, "Sign in with an email address to continue.", 403);
  }
  return {
    async verificationStatus(_, actor) {
      requireAccount(actor);
      const entry = await challenge(actor.id).get();
      return {
        sent: Boolean(
          entry.get("sent") === true &&
          entry.get("codeHash") &&
          entry.get("remaining") > 0 &&
          entry.get("validUntil") > now() &&
          entry.get("emailKey") === digest(actor.verifiedEmail)
        ),
      };
    },
    async sendVerificationCode(_, actor) {
      requireAccount(actor);
      const user = await auth().getUser(actor.id);
      check(
        !user.disabled && !user.emailVerified && user.email?.toLowerCase() === actor.verifiedEmail,
        "Reload your account and try again.",
        409
      );
      const time = now(),
        day = Math.floor(time / dayMs);
      const emailKey = digest(actor.verifiedEmail);
      const code = String(randomInt(1000000)).padStart(6, "0");
      const codeHash = digest(actor.id, emailKey, code);
      const ref = challenge(actor.id);
      const recipient = db.doc("requestLimits/verify-recipient-" + emailKey);
      const daily = db.doc("requestLimits/verify-daily");
      await db.runTransaction(async tx => {
        const [previous, destination, site] = await tx.getAll(ref, recipient, daily);
        const expire = Timestamp.fromMillis(time + 2 * dayMs);
        check(
          (previous.get("resendAt") || 0) <= time && (destination.get("resendAt") || 0) <= time,
          "Wait one minute before requesting another code.",
          429
        );
        for (const [meter, max] of [
          [destination, 4],
          [site, 40],
        ]) {
          const count = (meter.get("day") === day ? meter.get("count") : 0) + 1;
          check(count <= max, "Today’s code limit was reached. Use a verification link.", 429);
          tx.set(meter.ref, { day, count, resendAt: time + cooldown, expiresAt: expire });
        }
        tx.set(ref, {
          emailKey,
          codeHash,
          sent: false,
          remaining: 5,
          validUntil: time + lifetime,
          resendAt: time + cooldown,
          expiresAt: expire,
        });
      });
      try {
        await send(user.email, code);
      } catch {
        check(false, "The code couldn’t be sent. Use a verification link or try again in a minute.", 502);
      }
      await db.runTransaction(async tx => {
        const current = await tx.get(ref);
        if (current.get("codeHash") === codeHash) tx.update(ref, { sent: true });
      });
      return { sent: true };
    },
    async verifyEmailCode({ code }, actor) {
      requireAccount(actor);
      const user = await auth().getUser(actor.id);
      check(
        !user.disabled && user.email?.toLowerCase() === actor.verifiedEmail,
        "Reload your account and try again.",
        409
      );
      if (user.emailVerified) return { verified: true };
      const emailKey = digest(actor.verifiedEmail),
        ref = challenge(actor.id);
      const result = await db.runTransaction(async tx => {
        const row = (await tx.get(ref)).data();
        if (
          !row?.sent ||
          !row.codeHash ||
          row.emailKey !== emailKey ||
          row.validUntil <= now() ||
          row.remaining <= 0
        )
          return "expired";
        const match = timingSafeEqual(
          Buffer.from(row.codeHash, "hex"),
          Buffer.from(digest(actor.id, emailKey, code), "hex")
        );
        tx.update(ref, { remaining: row.remaining - 1, codeHash: match ? null : row.codeHash });
        return match ? "accepted" : row.remaining === 1 ? "expired" : "incorrect";
      });
      check(
        result === "accepted",
        result === "incorrect"
          ? "That code is incorrect. Check it and try again."
          : "Request a new verification code.",
        400
      );
      // Firebase creates and redeems the email-bound action. The app never sets
      // emailVerified directly from a request.
      let actionCode;
      try {
        const link = await auth().generateEmailVerificationLink(user.email);
        actionCode = new URL(link).searchParams.get("oobCode");
      } catch {}
      check(
        actionCode,
        "Verification couldn’t finish. Use a verification link or request another code.",
        502
      );
      return { actionCode };
    },
  };
}

async function deliver(to, code) {
  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    redirect: "error",
    signal: AbortSignal.timeout(8000),
    headers: { Authorization: "Bearer " + process.env.RESEND_API_KEY, "Content-Type": "application/json" },
    body: JSON.stringify({
      from: process.env.VERIFICATION_FROM,
      to: [to],
      subject: "Your Altruit verification code",
      text: `Your Altruit verification code is ${code}. It expires in 10 minutes. If you didn’t request it, ignore this email.`,
    }),
  });
  if (!response.ok) throw Error("Verification email rejected");
}

module.exports = { emailVerification };
