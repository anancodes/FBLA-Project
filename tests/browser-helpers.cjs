const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");
const assert = require("node:assert/strict");
const { chromium } = require("playwright");
const root = path.resolve(__dirname, "../volunteerhub-web/vh-web");
let browser, server, url;
exports.start = async () => {
  server = http.createServer((req, res) => {
    const pathname = new URL(req.url, "http://localhost").pathname;
    // Cover every tab, including popups whose first scripts can race Playwright routing.
    if (pathname === "/js/firebase-config.js") {
      res.writeHead(200, { "Content-Type": "text/javascript" });
      return res.end("window.FIREBASE_CONFIG = {}; window.VH_OFFLINE_WORKBOOK = true;");
    }
    const pdfLib = /^\/js\/pdfjs\/(pdf(?:\.worker)?\.min\.mjs)$/.exec(pathname);
    const file = pdfLib
      ? require.resolve("pdfjs-dist/build/" + pdfLib[1])
      : path.resolve(root, decodeURIComponent(pathname).slice(1) || "index.html");
    if (!pdfLib && !file.startsWith(root + path.sep)) return res.writeHead(403).end();
    fs.readFile(file, (err, data) => {
      if (err) return res.writeHead(404).end();
      if (path.extname(file) === ".mp4") {
        res.setHeader("Accept-Ranges", "bytes");
        const range = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range || "");
        if (range) {
          const first = Number(range[1]),
            last = range[2] ? Math.min(data.length - 1, Number(range[2])) : data.length - 1;
          if (first > last) return res.writeHead(416, { "Content-Range": "bytes */" + data.length }).end();
          res.statusCode = 206;
          res.setHeader("Content-Range", `bytes ${first}-${last}/${data.length}`);
          data = data.subarray(first, last + 1);
        }
        res.setHeader("Content-Length", data.length);
      }
      res.setHeader(
        "Content-Type",
        {
          ".html": "text/html",
          ".css": "text/css",
          ".js": "text/javascript",
          ".mjs": "text/javascript",
          ".mp4": "video/mp4",
          ".webp": "image/webp",
          ".svg": "image/svg+xml",
          ".woff2": "font/woff2",
        }[path.extname(file)] || "application/octet-stream"
      );
      res.end(data);
    });
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  url = `http://127.0.0.1:${server.address().port}`;
  browser = await chromium.launch({
    executablePath:
      process.env.BROWSER_PATH || (fs.existsSync("/usr/bin/chromium") ? "/usr/bin/chromium" : undefined),
    args: ["--no-sandbox"],
  });
};
exports.stop = async () => {
  if (browser) await browser.close();
  if (server) await new Promise(resolve => server.close(resolve));
};
exports.page = async (t, options = {}) => {
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, ...options }),
    errors = [];
  page.on("pageerror", e => errors.push(e.message));
  t.after(async () => {
    await page.close();
    assert.deepEqual(errors, [], "No uncaught app errors");
  });
  await page.goto(url);
  return page;
};
exports.signIn = async (page, id = 2) => {
  const email = await page.evaluate(id => {
    state.users.forEach(u => (u.toured = true));
    return state.users.find(user => user.id === id).email;
  }, id);
  if (!(await page.locator("#loginForm").count()))
    await page.locator('.public-header a[href="#login"]').click();
  await page.locator("#li-email").fill(email);
  await page.locator("#li-pass").fill("demo1234");
  await page.locator('#loginForm [type="submit"]').click();
  await page.waitForSelector(".pv-sidebar");
};

exports.loadAxe = async (page, path) => {
  if (await page.evaluate(() => !!window.axe)) return;
  const url = new URL("/fixture/axe.js", page.url()).href;
  await page.route(url, route => route.fulfill({ path, contentType: "text/javascript" }));
  await page.addScriptTag({ url });
};
