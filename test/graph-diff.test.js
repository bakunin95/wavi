"use strict";
// Semantic diff: added/removed files, added/removed edges, behaviour changes
// (capabilities) on files present in both graphs.
var assert = require("assert");
var cp = require("child_process");
var fs = require("fs");
var os = require("os");
var path = require("path");

var diffLib = require("../src/lib/graphDiff");

var BIN = path.resolve(__dirname, "..", "bin", "wavi");

function fileNode(file, caps) {
  return {
    id: "file:" + file, name: file, type: "Global", file: file, path: file,
    isGlobal: true, capabilities: caps || []
  };
}

function graph(nodes, edges) {
  return { schemaVersion: 1, nodes: nodes, edges: edges };
}

function edge(from, to, relationship, label) {
  return {
    id: from + ">" + to + ":" + relationship,
    from: from, to: to, relationship: relationship, label: label || relationship
  };
}

var OLD = graph(
  [fileNode("a.html"), fileNode("b.html", [{ kind: "network", name: "GET /api/old" }])],
  [edge("file:a.html", "file:b.html", "navigatesTo")]
);
var NEW = graph(
  [fileNode("a.html"),
   fileNode("b.html", [{ kind: "network", name: "GET /api/new" }]),
   fileNode("c.html")],
  [edge("file:a.html", "file:c.html", "navigatesTo"),
   edge("file:b.html", "file:c.html", "navigatesTo")]
);

describe("graph diff", function () {
  it("finds added and removed files, edges and capability changes", function () {
    var diff = diffLib.diffGraphs(diffLib.loadGraph(writeTmp(OLD)), diffLib.loadGraph(writeTmp(NEW)));
    assert.deepStrictEqual(diff.addedFiles.map(function (n) { return n.path; }), ["c.html"]);
    assert.deepStrictEqual(diff.removedFiles.map(function (n) { return n.path; }), []);
    assert.strictEqual(diff.addedEdges.length, 2);
    assert.strictEqual(diff.removedEdges.length, 1);
    assert.strictEqual(diff.removedEdges[0].from, "file:a.html");
    assert.strictEqual(diff.capabilityChanges.length, 1);
    assert.strictEqual(diff.capabilityChanges[0].file, "b.html");
    assert.deepStrictEqual(
      diff.capabilityChanges[0].added.map(function (c) { return c.name; }), ["GET /api/new"]);
    assert.deepStrictEqual(
      diff.capabilityChanges[0].removed.map(function (c) { return c.name; }), ["GET /api/old"]);
  });

  it("says so plainly when nothing changed", function () {
    var diff = diffLib.diffGraphs(diffLib.loadGraph(writeTmp(OLD)), diffLib.loadGraph(writeTmp(OLD)));
    assert.strictEqual(diffLib.formatDiff(diff, diffLib.loadGraph(writeTmp(OLD)), diffLib.loadGraph(writeTmp(OLD))),
      "No architecture changes.");
  });

  it("formats the change as a PR-readable summary", function () {
    var oldG = diffLib.loadGraph(writeTmp(OLD));
    var newG = diffLib.loadGraph(writeTmp(NEW));
    var text = diffLib.formatDiff(diffLib.diffGraphs(oldG, newG), oldG, newG);
    assert.ok(text.indexOf("+ file c.html") !== -1, text);
    assert.ok(text.indexOf("- a.html links to b.html") !== -1, text);
    assert.ok(text.indexOf("+ b.html now network GET /api/new") !== -1, text);
    assert.ok(text.indexOf("- b.html no longer network GET /api/old") !== -1, text);
  });

  it("also diffs old graphs with positional numeric ids", function () {
    var oldNumeric = {
      nodes: [
        { id: 0, key: 0, name: "a.html", type: "Global", file: "a.html", path: "a.html", isGlobal: true, capabilities: [] },
        { id: 1, key: 1, name: "b.html", type: "Global", file: "b.html", path: "b.html", isGlobal: true, capabilities: [] }
      ],
      edges: [{ id: "e0", from: 0, to: 1, relationship: "navigatesTo", label: "navigatesTo" }]
    };
    var diff = diffLib.diffGraphs(diffLib.loadGraph(writeTmp(oldNumeric)), diffLib.loadGraph(writeTmp(NEW)));
    assert.strictEqual(diff.addedEdges.length, 2);
    assert.strictEqual(diff.removedEdges.length, 1, "the a->b edge is really gone, resolved by content not by number");
    assert.strictEqual(diff.removedEdges[0].from, "file:a.html");
    assert.deepStrictEqual(diff.addedFiles.map(function (n) { return n.path; }), ["c.html"]);
  });

  it("runs from the CLI and reports a new file", function () {
    var tmp = fs.mkdtempSync(path.join(os.tmpdir(), "wavi-diff-cli-"));
    var site = path.join(tmp, "site");
    fs.mkdirSync(site);
    fs.writeFileSync(path.join(site, "a.html"),
      "<html><head><link rel=\"stylesheet\" href=\"a.css\"></head><body></body></html>");
    fs.writeFileSync(path.join(site, "a.css"), "body { color: red; }");
    cp.execFileSync(process.execPath, [BIN, site, path.join(tmp, "g1.mmd"), "--no-svg", "--no-cache"], { stdio: "pipe" });
    fs.renameSync(path.join(tmp, "wavi-graph.json"), path.join(tmp, "g1.json"));
    fs.writeFileSync(path.join(site, "b.html"), "<html><body>hi</body></html>");
    cp.execFileSync(process.execPath, [BIN, site, path.join(tmp, "g2.mmd"), "--no-svg", "--no-cache"], { stdio: "pipe" });
    fs.renameSync(path.join(tmp, "wavi-graph.json"), path.join(tmp, "g2.json"));
    var out = cp.execFileSync(process.execPath, [BIN, "diff", path.join(tmp, "g1.json"), path.join(tmp, "g2.json")], { encoding: "utf8" });
    assert.ok(out.indexOf("+ file b.html") !== -1, out);
    fs.rmSync(tmp, { recursive: true, force: true });
  });
});

function writeTmp(obj) {
  var file = path.join(os.tmpdir(), "wavi-diff-" + Math.random().toString(36).slice(2) + ".json");
  fs.writeFileSync(file, JSON.stringify(obj), "utf8");
  return file;
}
