"use strict";
// `wavi brief`: a deterministic AGENTS.md from the graph.
var assert = require("assert");
var cp = require("child_process");
var fs = require("fs");
var os = require("os");
var path = require("path");

var graphDiff = require("../src/lib/graphDiff");
var briefLib = require("../src/lib/brief");

var BIN = path.resolve(__dirname, "..", "bin", "wavi");

function buildGraph() {
  var tmp = fs.mkdtempSync(path.join(os.tmpdir(), "wavi-brief-"));
  var site = path.join(tmp, "site");
  fs.mkdirSync(path.join(site, "server"), { recursive: true });
  fs.writeFileSync(path.join(site, "server", "db.js"), "export function query() { return 1; }\n");
  fs.writeFileSync(path.join(site, "server", "app.js"),
    "import { query } from \"./db.js\";\napp.get(\"/api/users\", () => query());\n");
  cp.execFileSync(process.execPath, [BIN, site, path.join(tmp, "g.mmd"), "--no-svg", "--no-cache"], { stdio: "pipe" });
  var graphPath = path.join(tmp, "wavi-graph.json");
  return { tmp: tmp, graphPath: graphPath, graph: graphDiff.loadGraph(graphPath) };
}

describe("brief", function () {
  var fx;
  before(function () { fx = buildGraph(); });
  after(function () { fs.rmSync(fx.tmp, { recursive: true, force: true }); });

  it("covers counts, hubs, routes, the MCP config and the checks", function () {
    var text = briefLib.generateBrief(fx.graph, { graphPath: fx.graphPath });
    assert.ok(text.indexOf("2 files") !== -1, text);
    assert.ok(text.indexOf("GET /api/users") !== -1, text);
    assert.ok(text.indexOf("server/app.js") !== -1, text);
    assert.ok(text.indexOf("wavi mcp") !== -1, text);
    assert.ok(text.indexOf("\"mcpServers\"") !== -1, text);
    assert.ok(text.indexOf("--check") !== -1, text);
    assert.ok(text.indexOf("wavi diff") !== -1, text);
    assert.ok(text.indexOf("Do not invent architecture") !== -1, text);
  });

  it("is deterministic: the same graph gives the same brief", function () {
    var a = briefLib.generateBrief(fx.graph, { graphPath: fx.graphPath });
    var b = briefLib.generateBrief(fx.graph, { graphPath: fx.graphPath });
    assert.strictEqual(a, b);
  });

  it("writes AGENTS.md from the CLI, and --stdout prints instead", function () {
    var out = path.join(fx.tmp, "AGENTS.md");
    var written = cp.spawnSync(process.execPath, [BIN, "brief", fx.graphPath, out], { encoding: "utf8" });
    assert.strictEqual(written.status, 0, written.stdout + written.stderr);
    assert.ok(fs.existsSync(out));
    assert.ok(fs.readFileSync(out, "utf8").indexOf("GET /api/users") !== -1);
    var emptyDir = fs.mkdtempSync(path.join(os.tmpdir(), "wavi-brief-stdout-"));
    var printed = cp.spawnSync(process.execPath, [BIN, "brief", fx.graphPath, "--stdout"], { encoding: "utf8", cwd: emptyDir });
    assert.strictEqual(printed.status, 0, printed.stdout + printed.stderr);
    assert.ok(printed.stdout.indexOf("GET /api/users") !== -1);
    assert.strictEqual(fs.existsSync(path.join(emptyDir, "AGENTS.md")), false, "--stdout must not write a file");
    fs.rmSync(emptyDir, { recursive: true, force: true });
  });

  it("exits 1 with a plain message when the graph does not exist", function () {
    var res = cp.spawnSync(process.execPath, [BIN, "brief", "no-such-graph.json"], { encoding: "utf8" });
    assert.strictEqual(res.status, 1);
    assert.ok(res.stderr.indexOf("cannot read") !== -1, res.stderr);
  });
});
