"use strict";

// The page loads classic scripts in one global scope. Checking each separately
// would hide duplicate declarations and report valid cross-file calls as errors.
const { readFileSync, readdirSync } = require("node:fs");
const { Linter } = require("eslint");
const js = require("@eslint/js");
const globals = require("globals");
const web = "volunteerhub-web/vh-web";
const read = file => readFileSync(file, "utf8");
const linter = new Linter();
const rules = {
  ...js.configs.recommended.rules,
  // Our input validators deliberately match ASCII control characters.
  "no-control-regex": "off",
  "no-empty": ["error", { allowEmptyCatch: true }],
  "no-unused-vars": ["error", { argsIgnorePattern: "^_", caughtErrors: "none", ignoreRestSiblings: true }],
  "no-redeclare": ["error", { builtinGlobals: false }],
  "no-lone-blocks": "error",
  "no-self-compare": "error",
  "no-unneeded-ternary": "error",
  "no-unreachable-loop": "error",
  "no-var": "error",
  "prefer-const": "error",
};

function check(source, sourceType, bindings, locate) {
  const config = { languageOptions: { sourceType, globals: bindings }, rules };
  for (const issue of linter.verify(source, config)) {
    const { file, line } = locate(issue.line);
    console.error(file + ":" + line + ":" + issue.column, issue.message, issue.ruleId || "");
    process.exitCode = 1;
  }
}

// Map errors in the combined program to the file and line an author can edit.
const lines = [];
const files = [...read(web + "/index.html").matchAll(/<script src="(js\/[^"?]+\.js)(?:\?[^"]*)?"/g)]
  .map(match => match[1])
  .filter(file => !file.startsWith("js/vendor/") && file !== "js/zipdata.js");
if (!files.length || files.at(-1) !== "js/app.js")
  throw Error("Check the application script order in index.html.");
const browser = files
  .map(path => {
    const file = web + "/" + path;
    const source = read(file);
    source.split("\n").forEach((_, index) => lines.push({ file, line: index + 1 }));
    return source;
  })
  .join("\n");
const clientGlobals = {
  ...globals.browser,
  ZIP_DATA: "readonly",
  firebase: "readonly",
  qrcode: "readonly",
  module: "readonly",
  require: "readonly",
};
check(browser, "script", clientGlobals, line => lines[line - 1]);

// Playwright callbacks run in the page. Allow its top-level declarations and
// mock globals without turning off undefined-variable checks in the test runner.
const pageBindings = { ...globals.node, ...clientGlobals };
for (const match of browser.matchAll(/^(?:const|let|(?:async )?function)\s+(\w+)/gm)) {
  pageBindings[match[1]] = "readonly";
}
for (const dir of ["api", "functions", "scripts", "tests"]) {
  for (const name of readdirSync(dir).filter(name => /\.c?js$/.test(name))) {
    const file = dir + "/" + name;
    const source = read(file);
    const bindings = dir === "tests" ? { ...pageBindings } : globals.node;
    if (dir === "tests") {
      for (const match of source.matchAll(/window\.(\w+)\s*=/g)) bindings[match[1]] = "writable";
    }
    check(source, "commonjs", bindings, line => ({ file, line }));
  }
}
if (!process.exitCode) console.log("Application, server, scripts and tests passed ESLint.");
