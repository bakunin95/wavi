"use strict";
// The diagram must document behaviour and roles, not only containers: page navigation, JS side effects,
// CSS/page reachability, intact values, and no document-skeleton noise.
var assert = require("assert");
var cp = require("child_process");
var fs = require("fs");
var os = require("os");
var path = require("path");

var BIN = path.resolve(__dirname, "..", "bin", "wavi");

function makeSite(files) {
  var root = fs.mkdtempSync(path.join(os.tmpdir(), "wavi-semantics-"));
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
  var report = fs.readFileSync(path.join(root, "out", "architecture-report.md"), "utf8");
  var byId = {};
  graph.nodes.forEach(function (node) { byId[node.id] = node; });
  return {
    graph: graph,
    report: report,
    node: function (relPath) { return graph.nodes.filter(function (n) { return n.path === relPath; })[0]; },
    edges: function () {
      return graph.edges.map(function (edge) {
        return byId[edge.from].path + " -> " + byId[edge.to].path + " (" + edge.relationship + ")";
      });
    }
  };
}

describe("semantics: what the code does, not just what it contains", function () {
  this.timeout(60000);

  var site = {
    "site/a.html": "<!doctype html><html lang=\"en\"><head><title>Home</title>" +
      "<link rel=\"stylesheet\" href=\"css/main.css\"></head><body>" +
      "<a href=\"b.html\">B</a><script src=\"app.js\"></script></body></html>",
    "site/b.html": "<!doctype html><html><body>" +
      "<link rel=\"stylesheet\" href=\"css/main.css\"></body></html>",
    "site/css/main.css": ":root { --brand: #0af; }\nbody { background-color: #ccc; }\n.empty {}\n",
    "site/app.js": [
      "var fooClass = { a: 1, run: function () {} };",
      "const handler = () => {};",
      "alert(\"hello\");",
      "fetch(\"/api/users\", { method: \"POST\" });",
      "document.querySelector(\"#save\").addEventListener(\"click\", handler);",
      "localStorage.setItem(\"token\", \"x\");"
    ].join("\n")
  };

  var result;
  before(function () {
    result = analyse(makeSite(site));
  });

  it("keeps CSS values and paths intact instead of stripping # and /", function () {
    var ruleNodes = result.graph.nodes.filter(function (n) { return !n.isGlobal && n.type === "css"; });
    var properties = ruleNodes.map(function (n) { return n.properties.join("\n"); }).join("\n");
    assert.ok(properties.indexOf("--brand : var = #0af") !== -1, properties);
    assert.ok(properties.indexOf("background-color = #ccc") !== -1, properties);
    var page = result.node("a.html");
    assert.ok(page.properties.join("\n").indexOf("css/main.css") !== -1, page.properties.join("\n"));
  });

  it("omits html/head/body boxes and empty CSS rules", function () {
    var members = result.graph.nodes.filter(function (n) { return !n.isGlobal; });
    var skeleton = members.filter(function (n) {
      return n.type === "html" || n.type === "body" || n.type === "head";
    });
    assert.deepStrictEqual(skeleton.map(function (n) { return n.name; }), [], "document skeleton boxes");
    assert.ok(members.every(function (n) { return n.name !== ".empty"; }), "empty CSS rule box");
  });

  it("draws page-to-page navigation", function () {
    var edges = result.edges();
    assert.ok(edges.indexOf("a.html -> b.html (navigatesTo)") !== -1, edges.join("\n"));
  });

  it("records what a script does and exposes object-literal members", function () {
    var app = result.node("app.js");
    var kinds = app.capabilities.map(function (c) { return c.kind; });
    ["dialog", "network", "event", "storage"].forEach(function (kind) {
      assert.ok(kinds.indexOf(kind) !== -1, kind + " missing from " + kinds.join(", "));
    });
    var network = app.capabilities.filter(function (c) { return c.kind === "network"; })[0];
    assert.strictEqual(network.name, "POST");
    assert.strictEqual(network.detail, "/api/users");
    var objectClass = result.graph.nodes.filter(function (n) { return n.name === "fooClass"; })[0];
    assert.ok(objectClass, "object literal class missing");
    assert.ok(objectClass.methods.indexOf("+run()") !== -1, objectClass.methods.join(", "));
    assert.ok(objectClass.properties.indexOf("+a = 1") !== -1, objectClass.properties.join(", "));
  });

  it("links a stylesheet to the pages it actually styles and reports design tokens", function () {
    var edges = result.edges();
    assert.ok(edges.indexOf("css/main.css -> a.html (styles)") !== -1, edges.join("\n"));
    assert.ok(edges.indexOf("css/main.css -> b.html (styles)") !== -1, edges.join("\n"));
    assert.ok(result.report.indexOf("token --brand") !== -1, result.report);
  });

  it("writes a human-readable report with behaviour, not only structure", function () {
    assert.ok(result.report.indexOf("# Architecture report") !== -1);
    assert.ok(result.report.indexOf("**Does:**") !== -1, result.report);
    assert.ok(result.report.indexOf("navigates to: b.html") !== -1, result.report);
    assert.ok(result.report.indexOf("styles pages: a.html, b.html") !== -1, result.report);
  });
});
