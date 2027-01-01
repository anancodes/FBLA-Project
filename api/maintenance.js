"use strict";
const { timingSafeEqual } = require("node:crypto");
const { getServices } = require("../functions/runtime");
const { pruneLimits } = require("../functions/limits");
module.exports = async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  const secret = process.env.CRON_SECRET,
    expected = Buffer.from("Bearer " + secret),
    actual = Buffer.from(req.headers.authorization || "");
  if (
    req.method !== "GET" ||
    !secret ||
    secret.length < 32 ||
    actual.length !== expected.length ||
    !timingSafeEqual(actual, expected)
  ) {
    return res.status(401).end();
  }
  try {
    const config = getServices();
    await pruneLimits(config.db);
    await require("../functions/club-cleanup").resumeClubCleanup(config.db);
    res.status(204).end();
  } catch {
    res.status(503).end();
  }
};
