"use strict";
// MCP server over wavi-graph.json: each tool answered from the graph,
// plus the JSON-RPC protocol and the stdio transport.
var assert = require("assert");
var cp = require("child_process");
var fs = require("fs");
var os = require("os");
var path = require("path");

var mcp = require("../src/lib/mcpServer");

var BIN = path.resolve(__dirname, "..", "bin", "wavi");

function buildFixture() {
  var tmp = fs.mkdtempSync(path.join(os.tmpdir(), "wavi-mcp-"));
  var site = path.join(tmp, "site");
  fs.mkdirSync(path.join(site, "lib"), { recursive: true });
  fs.mkdirSync(path.join(site, "server"), { recursive: true });
  fs.mkdirSync(path.join(site, "pages"), { recursive: true });
  fs.writeFileSync(path.join(site, "lib", "util.js"), "export function fmt(x) { return String(x); }\n");
  fs.writeFileSync(path.join(site, "server", "db.js"),
    "import { fmt } from \"../lib/util.js\";\nexport function query() { return fmt(1); }\n");
  fs.writeFileSync(path.join(site, "server", "app.js"),
    "import { query } from \"./db.js\";\n" +
    "app.get(\"/api/users\", () => query());\n" +
    "app.post(\"/api/users\", () => query());\n");
  fs.writeFileSync(path.join(site, "pages", "home.js"),
    "import { query } from \"../server/db.js\";\nquery();\n");
  cp.execFileSync(process.execPath, [BIN, site, path.join(tmp, "g.mmd"), "--no-svg", "--no-cache"], { stdio: "pipe" });
  var graphPath = path.join(tmp, "wavi-graph.json");
  return { tmp: tmp, graphPath: graphPath, server: mcp.createMcpServer(graphPath) };
}

function call(server, name, args) {
  var res = mcp.callTool(server, name, args);
  assert.strictEqual(res.isError, undefined, JSON.stringify(res));
  return JSON.parse(res.content[0].text);
}

describe("mcp tools", function () {
  var fx;
  before(function () { fx = buildFixture(); });
  after(function () { fs.rmSync(fx.tmp, { recursive: true, force: true }); });

  it("get_file_context reports capabilities, members and both edge directions", function () {
    var ctx = call(fx.server, "get_file_context", { file: "server/app.js" });
    assert.strictEqual(ctx.file, "server/app.js");
    assert.ok(ctx.capabilities.some(function (c) { return c.kind === "route" && c.name === "GET /api/users"; }), JSON.stringify(ctx.capabilities));
    assert.ok(ctx.capabilities.some(function (c) { return c.kind === "route" && c.name === "POST /api/users"; }));
    assert.deepStrictEqual(ctx.dependsOn.map(function (e) { return e.file; }), ["server/db.js"]);
    var db = call(fx.server, "get_file_context", { file: "server/db.js" });
    // Top-level functions are methods of the file node, not member nodes.
    assert.ok(db.methods.some(function (m) { return m.indexOf("query") !== -1; }), JSON.stringify(db.methods));
    assert.ok(Array.isArray(db.members));
    assert.deepStrictEqual(db.dependsOn.map(function (e) { return e.file; }), ["lib/util.js"]);
    assert.deepStrictEqual(db.dependedOnBy.map(function (e) { return e.file; }).sort(), ["pages/home.js", "server/app.js"]);
  });

  it("get_file_context accepts a stable id and reports an unknown file with suggestions", function () {
    var ctx = call(fx.server, "get_file_context", { file: "file:server/db.js" });
    assert.strictEqual(ctx.file, "server/db.js");
    var res = mcp.callTool(fx.server, "get_file_context", { file: "db.js" });
    assert.strictEqual(res.isError, true);
    assert.ok(res.content[0].text.indexOf("unknown file") !== -1);
    assert.ok(res.content[0].text.indexOf("server/db.js") !== -1, res.content[0].text);
  });

  it("get_dependents walks the chain transitively, with depth and via", function () {
    var deps = call(fx.server, "get_dependents", { file: "lib/util.js" });
    assert.deepStrictEqual(deps.direct, ["server/db.js"]);
    var byFile = {};
    deps.transitive.forEach(function (d) { byFile[d.file] = d; });
    assert.strictEqual(byFile["server/db.js"].depth, 1);
    assert.strictEqual(byFile["pages/home.js"].depth, 2);
    assert.strictEqual(byFile["pages/home.js"].via, "server/db.js");
    assert.strictEqual(byFile["server/app.js"].depth, 2);
    assert.strictEqual(deps.total, 3);
    var directOnly = call(fx.server, "get_dependents", { file: "lib/util.js", transitive: false });
    assert.deepStrictEqual(directOnly.direct, ["server/db.js"]);
    assert.deepStrictEqual(directOnly.transitive, []);
  });

  it("get_routes lists every route, sorted, optionally for one file", function () {
    var routes = call(fx.server, "get_routes", {});
    assert.strictEqual(routes.total, 2);
    assert.deepStrictEqual(routes.routes.map(function (r) { return r.method + " " + r.path; }),
      ["GET /api/users", "POST /api/users"]);
    assert.strictEqual(routes.routes[0].file, "server/app.js");
    assert.strictEqual(routes.routes[0].handler, "inline");
    assert.deepStrictEqual(routes.routes[0].middleware, []);
    var oneFile = call(fx.server, "get_routes", { file: "server/app.js" });
    assert.strictEqual(oneFile.total, 2);
    var none = call(fx.server, "get_routes", { file: "lib/util.js" });
    assert.strictEqual(none.total, 0);
    assert.ok(none.note, "a graph with no routes says so");
  });

  it("get_impact gives the blast radius of an edit", function () {
    var impact = call(fx.server, "get_impact", { file: "server/db.js" });
    assert.deepStrictEqual(impact.directDependents, ["pages/home.js", "server/app.js"]);
    assert.strictEqual(impact.totalDependents, 2);
    assert.deepStrictEqual(impact.dependsOn, ["lib/util.js"]);
    assert.deepStrictEqual(impact.routes, []);
  });

  it("check_rules runs the same evaluator as the CLI, inline or from a file", function () {
    var bad = call(fx.server, "check_rules", { rules: { forbid: [{ from: "pages/**", to: "server/**" }] } });
    assert.strictEqual(bad.passed, false);
    assert.strictEqual(bad.counts.violations, 1);
    assert.strictEqual(bad.violations[0].id, "forbid:pages/**:server/**:pages/home.js:server/db.js");
    var waived = call(fx.server, "check_rules", {
      rules: { forbid: [{ from: "pages/**", to: "server/**" }] },
      baseline: ["forbid:pages/**:server/**:pages/home.js:server/db.js"]
    });
    assert.strictEqual(waived.passed, true);
    assert.strictEqual(waived.counts.waived, 1);
    var rulesPath = path.join(fx.tmp, "rules.json");
    fs.writeFileSync(rulesPath, JSON.stringify({ forbid: [{ from: "pages/**", to: "server/**" }] }));
    var fromFile = call(fx.server, "check_rules", { rulesPath: rulesPath });
    assert.strictEqual(fromFile.passed, false);
    var missing = mcp.callTool(fx.server, "check_rules", {});
    assert.strictEqual(missing.isError, true);
    assert.ok(missing.content[0].text.indexOf("needs `rules`") !== -1);
  });

  it("get_file_context lists member nodes defined in the file", function () {
    // A hand-built graph: classes/objects are member nodes, unlike plain functions.
    var server = mcp.createMcpServer({
      nodes: {
        "file:lib/store.js": { id: "file:lib/store.js", name: "lib/store.js", type: "js", file: "lib/store.js", path: "lib/store.js", isGlobal: true, capabilities: [], methods: [], properties: [] },
        "file:lib/store.js#class:Store": { id: "file:lib/store.js#class:Store", name: "Store", type: "class", file: "lib/store.js", path: "lib/store.js", isGlobal: false, capabilities: [], methods: ["+get(id)"], properties: [] }
      },
      edges: []
    });
    var ctx = call(server, "get_file_context", { file: "lib/store.js" });
    assert.strictEqual(ctx.members.length, 1);
    assert.strictEqual(ctx.members[0].name, "Store");
    assert.deepStrictEqual(ctx.members[0].methods, ["+get(id)"]);
  });

  it("unknown tools are an error naming the available ones", function () {
    var res = mcp.callTool(fx.server, "get_everything", {});
    assert.strictEqual(res.isError, true);
    assert.ok(res.content[0].text.indexOf("get_file_context") !== -1);
  });
});

describe("mcp protocol", function () {
  var fx;
  before(function () { fx = buildFixture(); });
  after(function () { fs.rmSync(fx.tmp, { recursive: true, force: true }); });

  it("answers initialize, tools/list, tools/call, ping; ignores notifications; rejects unknown methods", function () {
    var init = mcp.handleMessage(fx.server, { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18" } });
    assert.strictEqual(init.result.protocolVersion, "2025-06-18");
    assert.strictEqual(init.result.serverInfo.name, "wavi");
    assert.ok(init.result.capabilities.tools);
    var list = mcp.handleMessage(fx.server, { jsonrpc: "2.0", id: 2, method: "tools/list" });
    assert.deepStrictEqual(list.result.tools.map(function (t) { return t.name; }),
      ["get_file_context", "get_dependents", "get_routes", "get_impact", "check_rules"]);
    var called = mcp.handleMessage(fx.server, { jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "get_routes", arguments: {} } });
    var body = JSON.parse(called.result.content[0].text);
    assert.strictEqual(body.total, 2);
    assert.strictEqual(mcp.handleMessage(fx.server, { jsonrpc: "2.0", method: "notifications/initialized" }), null);
    assert.deepStrictEqual(mcp.handleMessage(fx.server, { jsonrpc: "2.0", id: 4, method: "ping" }).result, {});
    var unknown = mcp.handleMessage(fx.server, { jsonrpc: "2.0", id: 5, method: "resources/list" });
    assert.strictEqual(unknown.error.code, -32601);
    var bad = mcp.handleMessage(fx.server, { jsonrpc: "2.0", id: 6 });
    assert.strictEqual(bad.error.code, -32600);
  });
});

describe("mcp stdio", function () {
  it("serves a real client over pipes, and exits 1 without a graph", function (done) {
    this.timeout(15000);
    var fx = buildFixture();
    var child = cp.spawn(process.execPath, [BIN, "mcp", fx.graphPath], { stdio: ["pipe", "pipe", "pipe"] });
    var buffer = "";
    var responses = [];
    var timer = setTimeout(function () { child.kill(); done(new Error("mcp stdio timed out; got: " + buffer)); }, 10000);
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", function (chunk) {
      buffer += chunk;
      var idx;
      while ((idx = buffer.indexOf("\n")) !== -1) {
        responses.push(JSON.parse(buffer.slice(0, idx)));
        buffer = buffer.slice(idx + 1);
      }
      if (responses.length === 3) {
        clearTimeout(timer);
        try {
          assert.strictEqual(responses[0].result.serverInfo.name, "wavi");
          assert.strictEqual(responses[1].result.tools.length, 5);
          assert.strictEqual(JSON.parse(responses[2].result.content[0].text).total, 2);
        } catch (err) {
          child.kill();
          fs.rmSync(fx.tmp, { recursive: true, force: true });
          done(err);
          return;
        }
        child.stdin.end();
        child.on("close", function () {
          fs.rmSync(fx.tmp, { recursive: true, force: true });
          done();
        });
      }
    });
    child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18" } }) + "\n");
    child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/list" }) + "\n");
    child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "get_routes", arguments: {} } }) + "\n");
    child.stdin.write(JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }) + "\n");
  });

  it("exits 1 with a plain message when the graph does not exist", function () {
    var res = cp.spawnSync(process.execPath, [BIN, "mcp", "no-such-graph.json"], { encoding: "utf8" });
    assert.strictEqual(res.status, 1);
    assert.ok(res.stderr.indexOf("cannot read") !== -1, res.stderr);
    assert.ok(res.stderr.indexOf("Generate one first") !== -1, res.stderr);
  });
});
