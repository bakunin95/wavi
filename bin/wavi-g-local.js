#!/usr/bin/env node
"use strict";

var path = require("path");
var spawn = require("child_process").spawn;

var repoRoot = path.resolve(__dirname, "..");
process.env.WAVI_BIN = path.join(repoRoot, "bin", "wavi");

try {
  var electron = require("electron");
} catch (e) {
  console.error("Local dashboard requires Electron. From the wavi repo run: npm install electron");
  process.exit(1);
}

var child = spawn(electron, [path.join(repoRoot, "dashboard", "electron-main.js")], {
  stdio: "inherit",
  env: process.env,
  cwd: repoRoot
});
child.on("close", function (code) {
  process.exit(code || 0);
});
