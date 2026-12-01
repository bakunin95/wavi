"use strict";
// What a file exports is what the file is. module.exports / exports assignments
// were never recorded, so a file whose whole content is its exports rendered an
// empty class body — the functions existed in the code and never reached the diagram.
var assert = require("assert");
var cp = require("child_process");
var fs = require("fs");
var os = require("os");
var path = require("path");

var BIN = path.resolve(__dirname, "..", "bin", "wavi");

function makeSite(files) {
  var root = fs.mkdtempSync(path.join(os.tmpdir(), "wavi-exports-"));
  Object.keys(files).forEach(function (rel) {
    fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    fs.writeFileSync(path.join(root, rel), files[rel]);
  });
  return root;
}

function analyse(root) {
  var out = path.join(root, "out", "architecture.mmd");
  var result = cp.spawnSync(process.execPath, [BIN, path.join(root, "site"), out, "--no-cache", "--no-svg", "--json-index"], { encoding: "utf8" });
  assert.strictEqual(result.status, 0, result.stderr);
  var graph = JSON.parse(fs.readFileSync(path.join(root, "out", "wavi-graph.json"), "utf8"));
  return {
    graph: graph,
    node: function (relPath) { return graph.nodes.filter(function (n) { return n.path === relPath; })[0]; }
  };
}

describe("javascript exports are members of the file class", function () {
  this.timeout(60000);

  var site = {
    "site/viz.js": "module.exports = function Viz(dotSource) { return dotSource; };\n",
    "site/index.js": "var mediator = require('./lib/mediator');\n" +
      "module.exports = { analyze: mediator.analyze, version: '1.0' };\n",
    "site/lib/mediator.js": "module.exports = { analyze: function (options) {}, helper: 42 };\n",
    "site/api.js": "exports.get = function (id) {};\nmodule.exports.post = (body) => {};\n",
    "site/plain.js": "function topLevel() {}\nvar x = 1;\n",
    "site/reexport.js": "function serve() {}\nmodule.exports = { serve };\n"
  };

  var result;
  before(function () {
    result = analyse(makeSite(site));
  });

  it("records module.exports = function as a method", function () {
    var viz = result.node("viz.js");
    assert.ok(viz, "viz.js node missing");
    assert.ok(viz.methods.indexOf("+Viz(dotSource)") !== -1, viz.methods.join(", "));
  });

  it("records module.exports = { ... } members, functions as methods and values as properties", function () {
    var index = result.node("index.js");
    assert.ok(index.properties.indexOf("+analyze") !== -1, index.properties.join(", "));
    assert.ok(index.properties.indexOf("+version = 1.0") !== -1, index.properties.join(", "));
    var mediator = result.node("lib/mediator.js");
    assert.ok(mediator.methods.indexOf("+analyze(options)") !== -1, mediator.methods.join(", "));
    assert.ok(mediator.properties.indexOf("+helper = 42") !== -1, mediator.properties.join(", "));
  });

  it("records exports.foo = ... and module.exports.foo = ... assignments", function () {
    var api = result.node("api.js");
    assert.ok(api.methods.indexOf("+get(id)") !== -1, api.methods.join(", "));
    assert.ok(api.methods.indexOf("+post(body)") !== -1, api.methods.join(", "));
  });

  it("keeps top-level function declarations and variables as members", function () {
    var plain = result.node("plain.js");
    assert.ok(plain.methods.indexOf("+topLevel()") !== -1, plain.methods.join(", "));
    assert.ok(plain.properties.indexOf("+x = 1") !== -1, plain.properties.join(", "));
  });

  it("does not duplicate a re-export of a function defined in the same file", function () {
    var reexport = result.node("reexport.js");
    assert.strictEqual(
      reexport.methods.filter(function (m) { return m === "+serve()"; }).length, 1,
      reexport.methods.join(", ")
    );
    assert.ok(reexport.properties.indexOf("+serve") === -1, reexport.properties.join(", "));
  });
});
