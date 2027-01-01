"use strict";
if (process.env.VERCEL) throw new Error("Local test server only");
Object.assign(process.env, {
  NODE_ENV: "test",
  FIREBASE_PROJECT_ID: "demo-volunteerhub",
  FIREBASE_AUTH_EMULATOR_HOST: "127.0.0.1:9099",
  FIRESTORE_EMULATOR_HOST: "127.0.0.1:8875",
});
require("node:http").createServer(require("../api/[action].js")).listen(5001, "127.0.0.1");
