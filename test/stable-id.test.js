"use strict";
// Stable ids: an id means the same thing on every run, so a diff between two
// runs is a real change, not renumbering noise.
var assert = require("assert");
var cp = require("child_process");
var fs = require("fs");
var os = require("os");
var path = require("path");

var stableId = require("../src/lib/stableId");
var canonical = require("../src/lib/canonical");

var BIN = path.resolve(__dirname, "..", "bin", "wavi");
var EXAMPLE = path.resolve(__dirname, "..", "es5", "example", "website_example");

function fileClass(key, file, caps) {
  return { key: key, is_global: true, file: file, name: file, type: "Global", capabilities: caps || [] };
}

describe("stable ids", function () {
  it("derives a file id from its path and a member id from file + type + name", function () {
    assert.strictEqual(stableId.stableId(fileClass(0, "src/db.js")), "file:src/db.js");
    assert.strictEqual(
      stableId.stableId({ key: 1, is_global: false, file: "src/db.js", name: "query", type: "function" }),
      "file:src/db.js#function:query");
  });

  it("keeps the same ids when the input order changes and a file is added", function () {
    var before = canonical.canonicalize(
      [fileClass(0, "b.js"), fileClass(1, "a.js")], []).classes;
    var after = canonical.canonicalize(
      [fileClass(0, "a.js"), fileClass(1, "c.js"), fileClass(2, "b.js")], []).classes;
    var byId = {};
    before.forEach(function (c) { byId[c.file] = c.id; });
    after.forEach(function (c) { assert.strictEqual(c.id, byId[c.file] || c.id, c.file); });
    assert.strictEqual(byId["a.js"], "file:a.js");
    assert.strictEqual(byId["b.js"], "file:b.js");
  });

  it("suffixes identical members deterministically instead of merging them", function () {
    var anon = { key: 0, is_global: false, file: "x.js", name: "", type: "function" };
    var classes = canonical.canonicalize(
      [Object.assign({}, anon, { key: 0 }), Object.assign({}, anon, { key: 1 })], []).classes;
    assert.strictEqual(classes[0].id, "file:x.js#function:");
    assert.strictEqual(classes[1].id, "file:x.js#function:~2");
  });

  it("writes wavi-graph.json with stable string ids and schemaVersion 1", function () {
    var tmp = fs.mkdtempSync(path.join(os.tmpdir(), "wavi-stable-"));
    var out = path.join(tmp, "graph.mmd");
    cp.execFileSync(process.execPath, [BIN, EXAMPLE, out, "--no-svg", "--no-cache"], { stdio: "pipe" });
    var graph = JSON.parse(fs.readFileSync(path.join(tmp, "wavi-graph.json"), "utf8"));
    assert.strictEqual(graph.schemaVersion, 1);
    var byId = {};
    graph.nodes.forEach(function (n) {
      assert.strictEqual(typeof n.id, "string");
      assert.ok(n.id.indexOf("file:") === 0, n.id);
      byId[n.id] = n;
    });
    graph.edges.forEach(function (e) {
      assert.ok(byId[e.from], "edge from resolves: " + e.from);
      assert.ok(byId[e.to], "edge to resolves: " + e.to);
      assert.ok(e.id.indexOf(e.from) === 0, "edge id starts with its from id");
    });
    fs.rmSync(tmp, { recursive: true, force: true });
  });
});
