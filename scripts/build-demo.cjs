// Produce one portable HTML file for the competition's offline fallback.
// Use the production UI, local assets and the existing demo data path.
"use strict";
const fs = require("node:fs");
const path = require("node:path");
const { createHash } = require("node:crypto");
const web = path.resolve(__dirname, "../volunteerhub-web/vh-web");
const target = path.resolve(process.argv[2] || "Altruit-demo.html");
const read = file => fs.readFileSync(path.join(web, file), "utf8");
const asset = (file, mime) =>
  "data:" + mime + ";base64," + fs.readFileSync(path.join(web, file)).toString("base64");
const hashes = [];
let html = read("index.html").replace("images/altruit.svg", asset("images/altruit.svg", "image/svg+xml"));
html = html.replace(/<link rel="preload"[^>]+>\s*/g, "");
html = html.replace(/<link rel="stylesheet" href="([^"]+)">/g, (_, url) => {
  const file = url.split("?")[0];
  const css = read(file).replace(
    /url\("\.\.\/fonts\/([^"]+)"\)/g,
    (_, name) => 'url("' + asset("fonts/" + name, "font/woff2") + '")'
  );
  return "<style>" + css + "</style>";
});
html = html.replace(/<script src="([^"]+)"><\/script>/g, (_, url) => {
  const file = url.split("?")[0];
  let source =
    file === "js/firebase-config.js"
      ? "window.FIREBASE_CONFIG = {}; window.VH_OFFLINE_WORKBOOK = true;"
      : read(file);
  if (file === "js/event-address.js") {
    const buckets = Array.from({ length: 8 }, (_, i) => read("js/streets/" + i + ".json"));
    source += "\nwindow.VH_STREET_RANGES=" + JSON.stringify(buckets).replace(/</g, "\\u003c") + ";";
  }
  if (file === "js/schoolinks-pdf.js") {
    const modules = ["pdf.min.mjs", "pdf.worker.min.mjs"].map(
      name =>
        "data:text/javascript;base64," +
        fs.readFileSync(require.resolve("pdfjs-dist/build/" + name)).toString("base64")
    );
    source += "\nwindow.VH_OFFLINE_PDF_MODULES = " + JSON.stringify(modules) + ";";
  }
  if (file === "js/views/landing.js") {
    for (const photo of ["images/food-bank-volunteers.webp", "images/trail-volunteers.webp"]) {
      source = source.replace(photo, asset(photo, "image/webp"));
    }
  }
  source = source.replace(/<\/script/gi, "<\\/script").replace(/\r\n/g, "\n");
  hashes.push("'sha256-" + createHash("sha256").update(source).digest("base64") + "'");
  return "<script>" + source + "</script>";
});
const policy = [
  "default-src 'none'",
  "script-src data: " + hashes.join(" "),
  "style-src 'unsafe-inline'",
  "img-src data:",
  "font-src data:",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
].join("; ");
html = html.replace(
  /(<meta http-equiv="Content-Security-Policy" content=")[^"]+/,
  (_, prefix) => prefix + policy
);
const notices = [
  "fonts/Atkinson-Hyperlegible-Next-OFL.txt",
  "fonts/Bitter-OFL.txt",
  "fonts/Public-Sans-OFL.txt",
  "fonts/Source-Serif-4-OFL.txt",
  "licenses/zipcodes-MIT.txt",
  "licenses/qrcode-generator-MIT.txt",
  require.resolve("pdfjs-dist/LICENSE"),
];
const credits = notices
  .map(
    file =>
      "<h3>" +
      file.split("/").pop() +
      "</h3><pre>" +
      (path.isAbsolute(file) ? fs.readFileSync(file, "utf8") : read(file))
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;") +
      "</pre>"
  )
  .join("");
html = html.replace("</body>", '<template id="third-party-notices">' + credits + "</template>\n</body>");
fs.writeFileSync(target, html);
console.log("Wrote " + target);
