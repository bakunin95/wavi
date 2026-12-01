"use strict";
// The recommendation rules must finish on code with import cycles (the depth rule used to loop forever).
var assert = require("assert");
var cp = require("child_process");
var fs = require("fs");
var os = require("os");
var path = require("path");

var BIN = path.resolve(__dirname, "..", "bin", "wavi");

describe("recommendations on import cycles", function () {
  this.timeout(60000);

  it("finishes and writes recommendation.md when files import each other in a cycle", function () {
    var root = fs.mkdtempSync(path.join(os.tmpdir(), "wavi-cycle-"));
    var site = path.join(root, "site");
    fs.mkdirSync(site);
    fs.writeFileSync(path.join(site, "index.js"), "require('./a.js');");
    fs.writeFileSync(path.join(site, "a.js"), "require('./b.js');");
    fs.writeFileSync(path.join(site, "b.js"), "require('./a.js'); require('./c.js');");
    fs.writeFileSync(path.join(site, "c.js"), "require('./a.js');");
    var out = path.join(root, "out", "architecture.mmd");
    var result = cp.spawnSync(process.execPath, [BIN, site, out, "--no-cache", "--no-svg"], { encoding: "utf8", timeout: 30000 });
    assert.strictEqual(result.status, 0, result.stderr || result.stdout);
    assert.ok(fs.existsSync(path.join(root, "out", "recommendation.md")));
  });

  it("does not report declaration files as dead code", function () {
    var root = fs.mkdtempSync(path.join(os.tmpdir(), "wavi-dts-"));
    var site = path.join(root, "site");
    fs.mkdirSync(site);
    fs.writeFileSync(path.join(site, "index.js"), "module.exports = 1;");
    fs.writeFileSync(path.join(site, "types.d.ts"), "export declare const x: number;");
    var out = path.join(root, "out", "architecture.mmd");
    var result = cp.spawnSync(process.execPath, [BIN, site, out, "--no-cache", "--no-svg"], { encoding: "utf8", timeout: 30000 });
    assert.strictEqual(result.status, 0, result.stderr || result.stdout);
    var rec = fs.readFileSync(path.join(root, "out", "recommendation.md"), "utf8");
    assert.ok(rec.indexOf("types.d.ts") === -1, rec);
  });
});
