"use strict";
// Diagnostics engine: god modules, hubs, orphans, unreferenced files,
// coupling, cohesion, cycles — computed from the wavi graph.
var assert = require("assert");
var cp = require("child_process");
var fs = require("fs");
var path = require("path");

var diag = require("../src/lib/diagnostics");

var BIN = path.resolve(__dirname, "..", "bin", "wavi");
var SHOP = path.join(__dirname, "fixtures", "system-map-shop");
var GRAPH_FIXTURE = path.join(__dirname, "fixtures", "diagnostics-graph.json");

function fileNode(file, extra) {
  var node = {
    id: "file:" + file,
    name: file,
    type: "js",
    file: file,
    path: file,
    isGlobal: true,
    capabilities: [],
    methods: [],
    properties: []
  };
  return Object.assign(node, extra || {});
}

function cap(kind, name) {
  return { kind: kind, name: name || kind };
}

function edge(from, to) {
  return { from: "file:" + from, to: "file:" + to, relationship: "jsImport", label: "imports" };
}

function graph(files, edges) {
  var nodes = {};
  files.forEach(function (n) { nodes[n.id] = n; });
  return { nodes: nodes, edges: edges || [] };
}

function methods(n) {
  var out = [];
  for (var i = 0; i < n; i++) out.push("+fn" + i + "()");
  return out;
}

function kinds(report, kind) {
  return report.diagnostics.filter(function (d) { return d.kind === kind; });
}

describe("diagnostics", function () {
  it("god: many members across several responsibilities with high fan-out", function () {
    var targets = ["a.js", "b.js", "c.js", "d.js", "e.js", "f.js"].map(function (f) { return "src/" + f; });
    var files = [fileNode("src/god.js", {
      methods: methods(45),
      capabilities: [cap("route"), cap("db"), cap("cache")]
    })].concat(targets.map(function (f) { return fileNode(f); }));
    var edges = targets.map(function (f) { return edge("src/god.js", f); });
    var report = diag.diagnose(graph(files, edges), {});
    assert.strictEqual(kinds(report, "god").length, 1);
    assert.strictEqual(kinds(report, "god")[0].severity, "warning");
    assert.strictEqual(kinds(report, "god")[0].id, "god:src/god.js");
    // 3 kinds is below the cohesion threshold, so no cohesion twin.
    assert.strictEqual(kinds(report, "cohesion").length, 0);
  });

  it("god needs both signals: members alone is not enough", function () {
    var files = [fileNode("src/big.js", { methods: methods(50), capabilities: [cap("route")] })];
    var report = diag.diagnose(graph(files, []), {});
    assert.strictEqual(kinds(report, "god").length, 0);
  });

  it("hub: imported by many files", function () {
    var importers = [];
    var edges = [];
    for (var i = 0; i < 12; i++) {
      importers.push(fileNode("src/use" + i + ".js"));
      edges.push(edge("src/use" + i + ".js", "src/hub.js"));
    }
    var files = [fileNode("src/hub.js")].concat(importers);
    var report = diag.diagnose(graph(files, edges), {});
    assert.strictEqual(kinds(report, "hub").length, 1);
    assert.strictEqual(kinds(report, "hub")[0].severity, "info");
    assert.strictEqual(kinds(report, "hub")[0].metric.fanIn, 12);
  });

  it("coupling: references many files", function () {
    var targets = [];
    var edges = [];
    for (var i = 0; i < 12; i++) {
      targets.push(fileNode("src/dep" + i + ".js"));
      edges.push(edge("src/greedy.js", "src/dep" + i + ".js"));
    }
    var files = [fileNode("src/greedy.js")].concat(targets);
    var report = diag.diagnose(graph(files, edges), {});
    assert.strictEqual(kinds(report, "coupling").length, 1);
    assert.strictEqual(kinds(report, "coupling")[0].metric.fanOut, 12);
  });

  it("orphan: no edges in either direction; entries and tests are exempt", function () {
    var files = [
      fileNode("src/lost.js"),
      fileNode("src/server.js"),
      fileNode("src/thing.test.js")
    ];
    var report = diag.diagnose(graph(files, []), {});
    var orphans = kinds(report, "orphan").map(function (d) { return d.file; });
    assert.deepStrictEqual(orphans, ["src/lost.js"]);
  });

  it("unreferenced: imports others, imported by none — unless entry, page or test", function () {
    var files = [
      fileNode("src/old-util.js"),
      fileNode("src/app.js"),
      fileNode("src/helper.test.js"),
      fileNode("public/index.html", { type: "html" }),
      fileNode("src/used.js")
    ];
    var edges = [
      edge("src/old-util.js", "src/used.js"),
      edge("src/app.js", "src/used.js"),
      edge("src/helper.test.js", "src/used.js"),
      edge("public/index.html", "src/used.js")
    ];
    var report = diag.diagnose(graph(files, edges), {});
    var flagged = kinds(report, "unreferenced").map(function (d) { return d.file; });
    assert.deepStrictEqual(flagged, ["src/old-util.js"]);
  });

  it("cohesion: mixes several responsibilities even when small", function () {
    var files = [fileNode("src/mixer.js", {
      methods: methods(3),
      capabilities: [cap("route"), cap("db"), cap("cache"), cap("external")]
    })];
    var report = diag.diagnose(graph(files, []), {});
    assert.strictEqual(kinds(report, "cohesion").length, 1);
    assert.strictEqual(kinds(report, "cohesion")[0].severity, "info");
    assert.strictEqual(kinds(report, "god").length, 0);
  });

  it("cycle: a circle is an error with a stable id", function () {
    var files = [fileNode("src/a.js"), fileNode("src/b.js"), fileNode("src/c.js")];
    var edges = [edge("src/a.js", "src/b.js"), edge("src/b.js", "src/a.js")];
    var report = diag.diagnose(graph(files, edges), {});
    var cycles = kinds(report, "cycle");
    assert.strictEqual(cycles.length, 1);
    assert.strictEqual(cycles[0].severity, "error");
    assert.strictEqual(cycles[0].id, "cycle:src/a.js|src/b.js");
    assert.strictEqual(report.counts.error, 1);
  });

  it("cycle: a page+stylesheet pair is a link, not a circle", function () {
    var files = [fileNode("public/index.html", { type: "html" }), fileNode("public/style.css", { type: "css" })];
    var edges = [
      { from: "file:public/style.css", to: "file:public/index.html", relationship: "styles", label: "styles" },
      { from: "file:public/index.html", to: "file:public/style.css", relationship: "htmlToCss", label: "loads stylesheet" }
    ];
    var report = diag.diagnose(graph(files, edges), {});
    assert.strictEqual(kinds(report, "cycle").length, 0);
  });

  it("clean graph: no diagnostics", function () {
    var files = [fileNode("src/app.js"), fileNode("src/b.js"), fileNode("src/c.js")];
    var edges = [edge("src/app.js", "src/b.js"), edge("src/b.js", "src/c.js")];
    var report = diag.diagnose(graph(files, edges), {});
    assert.strictEqual(report.diagnostics.length, 0);
    assert.strictEqual(report.files, 3);
    assert.strictEqual(diag.formatDiagnostics(report), "No diagnostics — 3 files, nothing flagged.");
  });

  it("thresholds are tunable", function () {
    var importers = [fileNode("src/u0.js"), fileNode("src/u1.js")];
    var files = [fileNode("src/hub.js")].concat(importers);
    var edges = importers.map(function (n) { return edge(n.file, "src/hub.js"); });
    assert.strictEqual(kinds(diag.diagnose(graph(files, edges), {}), "hub").length, 0);
    assert.strictEqual(kinds(diag.diagnose(graph(files, edges), { hubFanIn: 2 }), "hub").length, 1);
  });

  it("formatDiagnostics: counts first, then one line per diagnostic", function () {
    var files = [fileNode("src/a.js"), fileNode("src/b.js")];
    var edges = [edge("src/a.js", "src/b.js"), edge("src/b.js", "src/a.js")];
    var report = diag.diagnose(graph(files, edges), {});
    var text = diag.formatDiagnostics(report);
    assert.ok(text.indexOf("1 diagnostic in 2 files: 1 error, 0 warnings, 0 info.") === 0);
    assert.ok(text.indexOf("ERROR cycle src/a.js — circular reference: src/a.js -> src/b.js -> src/a.js") !== -1);
  });

  it("CLI: diagnose --graph reports the fixture and exits 1 on a cycle", function () {
    var result = cp.spawnSync(process.execPath, [BIN, "diagnose", "--graph", GRAPH_FIXTURE], { encoding: "utf8" });
    assert.strictEqual(result.status, 1);
    assert.ok(result.stdout.indexOf("ERROR cycle src/a.js") !== -1);
    assert.ok(result.stdout.indexOf("WARNING god src/god.js") !== -1);
    assert.ok(result.stdout.indexOf("WARNING orphan src/lost.js") !== -1);
  });

  it("CLI: diagnose --graph --json prints a parseable report", function () {
    var result = cp.spawnSync(process.execPath, [BIN, "diagnose", "--graph", GRAPH_FIXTURE, "--json"], { encoding: "utf8" });
    assert.strictEqual(result.status, 1);
    var report = JSON.parse(result.stdout);
    assert.strictEqual(report.counts.error, 1);
    assert.ok(report.diagnostics.some(function (d) { return d.kind === "god"; }));
  });

  it("CLI: diagnose on a folder analyses it and prints a summary", function () {
    var result = cp.spawnSync(process.execPath, [BIN, "diagnose", SHOP, "--no-cache"], { encoding: "utf8" });
    assert.ok(result.status === 0 || result.status === 1, "exit code was " + result.status + ": " + result.stderr);
    assert.ok(/diagnostic/i.test(result.stdout), "expected a diagnostics summary, got: " + result.stdout);
  });
});
