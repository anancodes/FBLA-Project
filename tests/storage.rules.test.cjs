"use strict";
const test = require("node:test");
const { initializeTestEnvironment, assertFails } = require("@firebase/rules-unit-testing");
const { ref, uploadBytes, getMetadata, deleteObject, listAll } = require("firebase/storage");

test("Storage is closed to all clients, including former club logo paths", async t => {
  const env = await initializeTestEnvironment({
    projectId: "demo-volunteerhub",
    storage: { host: "127.0.0.1", port: 9199 },
  });
  t.after(() => env.cleanup());
  const path = "clubs/813/logo.webp";
  const data = new Uint8Array(32);
  await env.withSecurityRulesDisabled(ctx =>
    uploadBytes(ref(ctx.storage(), path), data, { contentType: "image/webp" })
  );
  for (const ctx of [
    env.unauthenticatedContext(),
    env.authenticatedContext("owner", { email_verified: true }),
  ]) {
    const file = ref(ctx.storage(), path);
    await assertFails(uploadBytes(file, data, { contentType: "image/webp" }));
    await assertFails(getMetadata(file));
    await assertFails(listAll(ref(ctx.storage(), "clubs/813")));
    await assertFails(deleteObject(file));
    await assertFails(uploadBytes(ref(ctx.storage(), "files/other"), data));
  }
});
