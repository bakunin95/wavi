"use strict";
// docs/wavi-graph.schema.json: valid JSON Schema, and a generated graph
// conforms to it. (No ajv in the repo, so the conformance check below is a
// small structural validator over the schema's required fields and types —
// it catches drift between the writer and the schema, which is the point.)
var assert = require("assert");
var cp = require("child_process");
var fs = require("fs");
var os = require("os");
var path = require("path");

var BIN = path.resolve(__dirname, "..", "bin", "wavi");
var EXAMPLE = path.resolve(__dirname, "..", "es5", "example", "website_example");
var SCHEMA_PATH = path.resolve(__dirname, "..", "docs", "wavi-graph.schema.json");

function isObject(v) { return v !== null && typeof v === "object" && !Array.isArray(v); }

function checkNode(node) {
  var problems = [];
  ["id", "name", "type", "path"].forEach(function (f) {
    if (typeof node[f] !== "string") problems.push("node." + f + " must be a string");
  });
  if (typeof node.isGlobal !== "boolean") problems.push("node.isGlobal must be a boolean");
  if (!Array.isArray(node.capabilities)) problems.push("node.capabilities must be an array");
  else node.capabilities.forEach(function (c, i) {
    if (!isObject(c) || typeof c.kind !== "string") problems.push("node.capabilities[" + i + "].kind must be a string");
  });
  if (typeof node.id === "string" && node.id.indexOf("file:") !== 0) problems.push("node.id must start with file:");
  if (node.properties !== undefined && !Array.isArray(node.properties)) problems.push("node.properties must be an array");
  if (node.methods !== undefined && !Array.isArray(node.methods)) problems.push("node.methods must be an array");
  return problems;
}

function checkEdge(edge) {
  var problems = [];
  ["id", "from", "to", "relationship", "label"].forEach(function (f) {
    if (typeof edge[f] !== "string") problems.push("edge." + f + " must be a string");
  });
  return problems;
}

function checkGraph(graph) {
  var problems = [];
  if (graph.schemaVersion !== 1) problems.push("schemaVersion must be 1");
  if (!Array.isArray(graph.nodes)) problems.push("nodes must be an array");
  if (!Array.isArray(graph.edges)) problems.push("edges must be an array");
  (graph.nodes || []).forEach(function (n) { problems.push.apply(problems, checkNode(n)); });
  (graph.edges || []).forEach(function (e) { problems.push.apply(problems, checkEdge(e)); });
  return problems;
}

describe("graph schema", function () {
  it("is a valid JSON Schema document for schemaVersion 1", function () {
    var schema = JSON.parse(fs.readFileSync(SCHEMA_PATH, "utf8"));
    assert.ok(typeof schema.$schema === "string" && schema.$schema.indexOf("json-schema.org") !== -1);
    assert.deepStrictEqual(schema.required.sort(), ["edges", "nodes", "schemaVersion"]);
    assert.strictEqual(schema.properties.schemaVersion.const, 1);
    assert.ok(schema.$defs.node, "node definition");
    assert.ok(schema.$defs.edge, "edge definition");
    assert.ok(schema.$defs.capability, "capability definition");
    assert.deepStrictEqual(schema.$defs.node.required.sort(),
      ["capabilities", "id", "isGlobal", "name", "path", "type"]);
  });

  it("a generated graph conforms, and a positional-id graph does not", function () {
    var tmp = fs.mkdtempSync(path.join(os.tmpdir(), "wavi-schema-"));
    cp.execFileSync(process.execPath, [BIN, EXAMPLE, path.join(tmp, "graph.mmd"), "--no-svg", "--no-cache"], { stdio: "pipe" });
    var graph = JSON.parse(fs.readFileSync(path.join(tmp, "wavi-graph.json"), "utf8"));
    assert.deepStrictEqual(checkGraph(graph), []);
    var old = JSON.parse(JSON.stringify(graph));
    old.schemaVersion = undefined;
    old.nodes.forEach(function (n, i) { n.id = i; });
    assert.ok(checkGraph(old).length > 0, "numeric ids must fail the schema check");
    fs.rmSync(tmp, { recursive: true, force: true });
  });
});
