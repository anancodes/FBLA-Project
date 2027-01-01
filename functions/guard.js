"use strict";

const { getAppCheck } = require("firebase-admin/app-check");

// Best effort per warm instance. Reject excess traffic before Auth/Firestore work.
// Bound memory even when every request comes from a different address.
function windowLimit(maxKeys = 2048, now = Date.now) {
  const counters = new Map();
  let minute;
  return (key, limit) => {
    const current = Math.floor(now() / 60000);
    if (current !== minute) {
      counters.clear();
      minute = current;
    }
    const count = counters.get(key) || 0;
    if (count >= limit || (!count && counters.size >= maxKeys)) return false;
    counters.set(key, count + 1);
    return true;
  };
}

function requestBodyLimit(action) {
  if (action === "importSchoolinksHours") return 700 * 1024;
  if (action === "sendHourReminders") return 36 * 1024;
  return 16 * 1024;
}

function guard({
  local,
  origin,
  acceptsOrigin = source => source === origin(),
  appId,
  verify = token => getAppCheck().verifyToken(token),
  allow = windowLimit(),
}) {
  return async (req, res) => {
    res.set({ "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", Vary: "Origin" });
    const deny = (status, error) => {
      res.status(status).json({ error });
      return false;
    };
    const source = req.get("origin");
    if (source) {
      if (!acceptsOrigin(source) && !(local && /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(source))) {
        return deny(403, "Open Altruit on its official website.");
      }
      res.set({
        "Access-Control-Allow-Origin": source,
        "Access-Control-Allow-Methods": "POST, OPTIONS",
        "Access-Control-Allow-Headers": "Authorization, Content-Type, X-Firebase-AppCheck",
        "Access-Control-Max-Age": "600",
      });
    }
    if (req.method === "OPTIONS") {
      res.status(204).end();
      return false;
    }
    if (req.method !== "POST") return deny(405, "Use POST for this request.");
    if (!req.is("application/json")) return deny(415, "Send a JSON request.");
    if (req.rawBody?.length > requestBodyLimit(req.action)) return deny(413, "This request is too large.");
    if (!req.body || typeof req.body !== "object" || Array.isArray(req.body))
      return deny(400, "Invalid request.");
    if (local) return true;
    // Use the platform's address, never a caller-supplied forwarding header.
    const ip = req.ip || "unknown";
    const guest = !req.get("authorization") && /^\/+register\/*$/.test(req.path);
    if (!allow("total", 600) || !allow("ip:" + ip, 240) || (guest && !allow("guest:" + ip, 30))) {
      res.set("Retry-After", "60");
      return deny(429, "Too many requests. Wait one minute and try again.");
    }
    const token = req.get("X-Firebase-AppCheck");
    if (token && token.length <= 4096) {
      try {
        const verified = await verify(token);
        if (!appId || verified.appId === appId) return true;
      } catch {
        /* do not log tokens or SDK error details */
      }
    }
    return deny(403, "Couldn’t verify this browser. Refresh Altruit and try again.");
  };
}

module.exports = { guard, windowLimit, requestBodyLimit };
