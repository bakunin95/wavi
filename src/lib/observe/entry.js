"use strict";
// Entry-point resolution for `wavi observe`: find the file to run and the
// arguments to pass it.
//
// The CLI used to look only at scripts.start (via a `node <file>` regex),
// package.json main, and a few conventional .js names, so apps that start
// from scripts.dev, a bin field, or a .ts file could not be observed at all,
// and no app arguments could be passed. json-server is the case that proved
// it: its entry is `src/bin.ts` via the dev script
// (`node --watch --experimental-strip-types src/bin.ts fixtures/db.json`),
// and it needs that db file as a positional argument.

var fs = require("fs");
var path = require("path");

var CODE_EXT = /\.(?:js|mjs|cjs|ts|mts|cts)$/;
// Flags that take a value: the token after one is the flag's value, never the
// entry file. --watch is dropped outright: a watcher restarting the app
// mid-run would break the observation.
var VALUE_FLAGS = { "--require": 1, "-r": 1, "--import": 1, "--config": 1, "--loader": 1, "--experimental-loader": 1 };
var DROP_FLAGS = { "--watch": 1, "--watch-path": 1 };

function splitScript(script) {
  // Split on whitespace, honouring single/double quotes (no escapes).
  var tokens = [];
  var cur = "";
  var quote = null;
  for (var i = 0; i < script.length; i++) {
    var ch = script[i];
    if (quote) {
      if (ch === quote) quote = null;
      else cur += ch;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (/\s/.test(ch)) {
      if (cur) { tokens.push(cur); cur = ""; }
    } else {
      cur += ch;
    }
  }
  if (cur) tokens.push(cur);
  return tokens;
}

// Parse one npm script: the entry file is the first token that looks like a
// code file and exists under folder; the tokens after it (minus --watch) are
// the app's arguments (e.g. json-server's db file).
function parseScript(script, folder) {
  var tokens = splitScript(script || "");
  var entry = null;
  var entryIdx = -1;
  for (var i = 0; i < tokens.length; i++) {
    var tok = tokens[i];
    if (VALUE_FLAGS[tok]) { i++; continue; } // skip the flag's value
    if (DROP_FLAGS[tok]) continue;
    if (tok[0] === "-") continue; // any other flag
    if (!CODE_EXT.test(tok)) continue;
    var full = path.join(folder, tok);
    try {
      if (fs.statSync(full).isFile()) { entry = full; entryIdx = i; break; }
    } catch (e) { /* not a file here */ }
  }
  if (!entry) return null;
  var args = [];
  for (var j = entryIdx + 1; j < tokens.length; j++) {
    var t = tokens[j];
    if (DROP_FLAGS[t] || t === "--") continue;
    args.push(t);
  }
  return { entry: entry, args: args };
}

function fileIfExists(folder, rel) {
  var full = path.join(folder, rel);
  try {
    if (fs.statSync(full).isFile()) return full;
  } catch (e) { /* not there */ }
  return null;
}

// Resolve the entry for an app folder. Returns {entry, args} or null.
// Order: scripts.start, scripts.dev, package.json main, bin, conventional
// names (.js then .ts). cliArgs (from `--` on the wavi command line) are
// appended after any script-derived args.
function resolveObserveEntry(folder, pkg, cliArgs) {
  pkg = pkg || {};
  var found = null;
  var scripts = pkg.scripts || {};
  if (scripts.start) found = parseScript(scripts.start, folder);
  if (!found && scripts.dev) found = parseScript(scripts.dev, folder);
  var entry = found && found.entry;
  var args = (found && found.args) || [];
  if (!entry && pkg.main) entry = fileIfExists(folder, pkg.main);
  if (!entry && pkg.bin) {
    var bin = null;
    if (typeof pkg.bin === "string") bin = pkg.bin;
    else if (pkg.bin && typeof pkg.bin === "object") bin = pkg.bin[Object.keys(pkg.bin)[0]];
    if (bin) entry = fileIfExists(folder, bin);
  }
  if (!entry) {
    var names = ["server.js", "app.js", "index.js", "src/server.js", "src/app.js", "src/index.js",
      "server.ts", "app.ts", "index.ts", "bin.ts", "src/server.ts", "src/app.ts", "src/index.ts", "src/bin.ts"];
    for (var i = 0; i < names.length && !entry; i++) entry = fileIfExists(folder, names[i]);
  }
  if (!entry) return null;
  if (cliArgs && cliArgs.length) args = args.concat(cliArgs);
  return { entry: entry, args: args };
}

module.exports = { resolveObserveEntry: resolveObserveEntry, parseScript: parseScript };
