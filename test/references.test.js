"use strict";
// Dependencies that are not written as plain import statements must still create edges.
var assert = require("assert");
var cp = require("child_process");
var fs = require("fs");
var os = require("os");
var path = require("path");

var BIN = path.resolve(__dirname, "..", "bin", "wavi");

function makeSite(files) {
  var root = fs.mkdtempSync(path.join(os.tmpdir(), "wavi-refs-"));
  Object.keys(files).forEach(function (rel) {
    fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    fs.writeFileSync(path.join(root, rel), files[rel]);
  });
  return root;
}

function analyse(root) {
  var out = path.join(root, "out", "architecture.mmd");
  cp.spawnSync(process.execPath, [BIN, path.join(root, "site"), out, "--no-cache", "--json-index"], { encoding: "utf8" });
  var graph = JSON.parse(fs.readFileSync(path.join(root, "out", "wavi-graph.json"), "utf8"));
  var byId = {};
  graph.nodes.forEach(function (n) { byId[n.id] = n.path; });
  return graph.edges.map(function (e) { return byId[e.from] + " -> " + byId[e.to] + " (" + e.relationship + ")"; });
}

describe("references that are not import statements", function () {
  this.timeout(60000);

  it("follows AMD define() dependency arrays", function () {
    var root = makeSite({
      "site/a.js": "define(['./b', 'c'], function (b, c) { return {}; });",
      "site/b.js": "define([], function () { return 1; });",
      "site/c.js": "define([], function () { return 2; });"
    });
    var edges = analyse(root);
    assert.ok(edges.indexOf("a.js -> b.js (jsImport)") !== -1, edges.join("\n"));
    assert.ok(edges.indexOf("a.js -> c.js (jsImport)") !== -1, edges.join("\n"));
  });

  it("follows dynamic import() expressions", function () {
    var root = makeSite({
      "site/a.js": "export async function load() { return import('./b.js'); }",
      "site/b.js": "export const x = 1;"
    });
    assert.ok(analyse(root).indexOf("a.js -> b.js (jsImport)") !== -1);
  });

  it("reads CommonJS files with a top-level return and a shebang", function () {
    var root = makeSite({
      "site/a.js": "#!/usr/bin/env node\nvar b = require('./b');\nif (!b) { return; }\nmodule.exports = b;",
      "site/b.js": "module.exports = 1;"
    });
    assert.ok(analyse(root).indexOf("a.js -> b.js (jsImport)") !== -1);
  });

  it("follows named re-exports in barrel files", function () {
    var root = makeSite({
      "site/index.js": "export { default as after } from './after.js';",
      "site/after.js": "export default function after() {}"
    });
    assert.ok(analyse(root).indexOf("index.js -> after.js (jsImport)") !== -1);
  });

  it("counts an HTML script src as a reference to the script", function () {
    var root = makeSite({
      "site/index.html": "<html><body><script src='app.js'></script></body></html>",
      "site/app.js": "var x = 1;"
    });
    assert.ok(analyse(root).some(function (e) { return e.indexOf("-> app.js") !== -1; }));
  });
});
