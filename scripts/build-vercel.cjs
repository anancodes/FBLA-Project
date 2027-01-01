"use strict";
const { cpSync, readFileSync, writeFileSync, mkdirSync, statSync } = require("node:fs");
const { resolve, extname } = require("node:path");
const source = resolve(__dirname, "../volunteerhub-web/vh-web");
const target = resolve(__dirname, "../public");
const key = process.env.FIREBASE_APP_CHECK_SITE_KEY?.trim() || "";
if (key && !/^[A-Za-z0-9_-]{20,120}$/.test(key)) throw Error("Check the public App Check site key.");
if (process.env.VERCEL_ENV === "production" && !key)
  throw Error("Set FIREBASE_APP_CHECK_SITE_KEY in Vercel Production before building Altruit.");
mkdirSync(target, { recursive: true });
for (const dir of ["index.html", "js", "css", "fonts", "images", "licenses"]) {
  cpSync(resolve(source, dir), resolve(target, dir), {
    recursive: true,
    filter: file =>
      statSync(file).isDirectory() ||
      dir === "licenses" ||
      (file.startsWith(resolve(source, "js/streets") + "/") && file.endsWith(".json")) ||
      (dir === "fonts" && file.endsWith("-OFL.txt")) ||
      [".html", ".css", ".js", ".woff2", ".webp", ".svg", ".png"].includes(extname(file)),
  });
}
const pdfTarget = resolve(target, "js/pdfjs");
mkdirSync(pdfTarget, { recursive: true });
for (const asset of ["pdf.min.mjs", "pdf.worker.min.mjs"]) {
  cpSync(require.resolve("pdfjs-dist/build/" + asset), resolve(pdfTarget, asset));
}
cpSync(require.resolve("pdfjs-dist/LICENSE"), resolve(target, "licenses/pdfjs-APACHE-2.0.txt"));
const config = resolve(target, "js/firebase-config.js");
writeFileSync(
  config,
  readFileSync(config, "utf8").replace('SITE_KEY = "";', "SITE_KEY = " + JSON.stringify(key) + ";")
);
const codesEnabled = Boolean(process.env.RESEND_API_KEY?.trim() && process.env.VERIFICATION_FROM?.trim());
if (codesEnabled)
  writeFileSync(config, readFileSync(config, "utf8") + "\nwindow.ALTRUIT_EMAIL_CODES = true;\n");
console.log(
  "Altruit static files built. App Check site key " + (key ? "included." : "absent. Live API disabled.")
);
