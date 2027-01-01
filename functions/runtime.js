"use strict";

const { initializeApp, cert, getApps } = require("firebase-admin/app");
const { getFirestore } = require("firebase-admin/firestore");
const { guard, requestBodyLimit } = require("./guard");
const { workspace } = require("./workspace");
const { isIP } = require("node:net");

function runtime() {
  const env = process.env;
  const projectId = env.FIREBASE_PROJECT_ID?.trim();
  // The Vercel dashboard accepts both multiline PEMs and JSON-escaped newlines.
  const privateKey = env.FIREBASE_PRIVATE_KEY?.trim()
    .replace(/^"([\s\S]*)"$/, "$1")
    .replace(/\\n/g, "\n")
    .trim();
  const local =
    !env.VERCEL &&
    env.NODE_ENV === "test" &&
    projectId === "demo-volunteerhub" &&
    env.FIRESTORE_EMULATOR_HOST === "127.0.0.1:8875" &&
    env.FIREBASE_AUTH_EMULATOR_HOST === "127.0.0.1:9099";
  const site = local
    ? "http://127.0.0.1:5001"
    : env.ALTRUIT_URL ||
      env.VOLUNTEERHUB_URL ||
      (env.VERCEL_PROJECT_PRODUCTION_URL && "https://" + env.VERCEL_PROJECT_PRODUCTION_URL);
  const url = new URL(site);
  if (
    !local &&
    (url.protocol !== "https:" ||
      url.username ||
      url.password ||
      projectId !== "volunteerhub-12975" ||
      env.FIREBASE_AUTH_EMULATOR_HOST ||
      env.FIRESTORE_EMULATOR_HOST ||
      !env.FIREBASE_APP_CHECK_SITE_KEY ||
      !privateKey ||
      !env.FIREBASE_CLIENT_EMAIL?.trim())
  )
    throw Error("Server credentials unavailable");
  if (!getApps().length) {
    const options = { projectId };
    if (!local)
      options.credential = cert({ projectId, clientEmail: env.FIREBASE_CLIENT_EMAIL.trim(), privateKey });
    initializeApp(options);
  }
  return {
    local,
    site: url.origin + "/",
    db: getFirestore(),
    secret: local ? "local-synthetic-traffic" : privateKey,
  };
}

let services;
function getServices() {
  if (services) return services;
  const config = runtime();
  const origin = new URL(config.site).origin;
  // Accept the previous production alias during the handover for links already shared.
  const acceptsOrigin = source =>
    source === origin ||
    (origin === "https://altruit.vercel.app" && source === "https://fbla-project-zeta.vercel.app");
  services = {
    ...config,
    acceptsOrigin,
    check: guard({ local: config.local, appId: "1:1095597784809:web:587e9813ad4381a703ba78", acceptsOrigin }),
    api: workspace(config.db, { secret: config.secret }),
  };
  return services;
}

// Normalize the Vercel Node request to the interface used by the existing guard.
// The local test harness passes an ordinary Node ServerResponse.
function adapt(req, res) {
  res.set = (name, value) => {
    if (typeof name === "string") res.setHeader(name, value);
    else for (const [key, item] of Object.entries(name)) res.setHeader(key, item);
    return res;
  };
  res.status = code => {
    res.statusCode = code;
    return res;
  };
  res.json = data => {
    res.setHeader("Content-Type", "application/json");
    res.end(JSON.stringify(data));
  };
  res.set({
    "Cache-Control": "private, no-store",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
  });
  const url = new URL(req.url, "http://localhost");
  const pathAction = url.pathname.match(/^\/api\/([a-zA-Z]+)$/)?.[1];
  const routed = url.searchParams.get("action");
  const action =
    pathAction ||
    (process.env.VERCEL && url.pathname === "/api/[action]" && /^[a-zA-Z]+$/.test(routed || "")
      ? routed
      : null);
  const get = name => req.headers[name.toLowerCase()];
  const ip = process.env.VERCEL ? get("x-vercel-forwarded-for") : req.socket.remoteAddress;
  return {
    path: "/" + action,
    action,
    url,
    method: req.method,
    get,
    ip: isIP(ip) ? ip : null,
    is: type => get("content-type")?.split(";")[0].trim().toLowerCase() === type,
  };
}

async function parseBody(req, request, res) {
  if (request.method !== "POST") return true;
  const reject = (status, error) => {
    res.status(status).json({ error });
    return false;
  };
  if (!request.is("application/json")) return reject(415, "Send a JSON request.");
  const limit = requestBodyLimit(request.action);
  if (Number(request.get("content-length")) > limit) return reject(413, "This request is too large.");
  try {
    if (req.body !== undefined) {
      request.rawBody = Buffer.from(JSON.stringify(req.body));
      if (request.rawBody.length > limit) return reject(413, "This request is too large.");
      request.body = req.body;
    } else {
      const chunks = [];
      let length = 0;
      for await (const chunk of req) {
        length += chunk.length;
        if (length > limit) return reject(413, "This request is too large.");
        chunks.push(chunk);
      }
      request.rawBody = Buffer.concat(chunks);
      request.body = JSON.parse(request.rawBody);
    }
  } catch {
    return reject(400, "Invalid JSON.");
  }
  return true;
}
module.exports = { getServices, adapt, parseBody };
