"use strict";
// Default Mermaid view draws files and classes as boxes; --detail adds every property and method.
var assert = require("assert");
var cp = require("child_process");
var fs = require("fs");
var os = require("os");
var path = require("path");

var BIN = path.resolve(__dirname, "..", "bin", "wavi");

function run(extraArgs) {
  var root = fs.mkdtempSync(path.join(os.tmpdir(), "wavi-view-"));
  var site = path.join(root, "site");
  fs.mkdirSync(site);
  fs.writeFileSync(path.join(site, "a.js"), "var counter = 1;\nfunction hello() {}\nclass Foo { bar() {} }\n");
  var out = path.join(root, "out", "architecture.mmd");
  var result = cp.spawnSync(process.execPath, [BIN, site, out, "--no-cache", "--json"].concat(extraArgs || []), { encoding: "utf8" });
  assert.strictEqual(result.status, 0, result.stderr);
  return fs.readFileSync(out, "utf8");
}

describe("Mermaid view", function () {
  this.timeout(60000);

  it("default view leaves members out of the boxes but keeps the classes", function () {
    var mmd = run([]);
    assert.ok(mmd.indexOf('File_a_js["a.js"]') !== -1, mmd);
    assert.ok(mmd.indexOf('["Foo"]') !== -1, mmd);
    assert.ok(mmd.indexOf("+hello()") === -1, mmd);
    assert.ok(mmd.indexOf("+counter") === -1, mmd);
  });

  it("--detail draws properties and methods", function () {
    var mmd = run(["--detail"]);
    assert.ok(mmd.indexOf("+hello()") !== -1, mmd);
    assert.ok(mmd.indexOf("+counter") !== -1, mmd);
  });
});
