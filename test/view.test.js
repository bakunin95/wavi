"use strict";
// Default Mermaid view draws files and classes as boxes; --detail adds every property and method.
var assert = require("assert");
var cp = require("child_process");
var fs = require("fs");
var os = require("os");
var path = require("path");
var graph = require("../src/lib/graph");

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

  it("default view draws the members of files and classes", function () {
    var mmd = run([]);
    assert.ok(mmd.indexOf('File_a_js["a.js"]') !== -1, mmd);
    assert.ok(mmd.indexOf('["Foo"]') !== -1, mmd);
    assert.ok(mmd.indexOf("+hello()") !== -1, mmd);
    assert.ok(mmd.indexOf("+counter") !== -1, mmd);
  });

  it("draws a rule between behaviour facts and properties in a file box", function () {
    var mmd = graph.createMermaid({}, [{
      key: 1,
      name: "lib/redis.js",
      file: "lib/redis.js",
      type: "js",
      is_global: true,
      capabilities: [{ kind: "cache", name: "orders:all", detail: "op=read" }],
      properties: ["+client"],
      methods: ["+get(key)"]
    }], []);
    var behaviour = mmd.indexOf("+cache orders:all");
    var rule = mmd.indexOf("────────────────────────");
    var prop = mmd.indexOf("+client");
    var method = mmd.indexOf("+get(key)");
    assert.ok(behaviour !== -1 && rule !== -1 && prop !== -1 && method !== -1, mmd);
    assert.ok(behaviour < rule && rule < prop && prop < method, mmd);
  });

  it("draws no rule when a file has behaviour but no properties", function () {
    var mmd = graph.createMermaid({}, [{
      key: 1,
      name: "lib/redis.js",
      file: "lib/redis.js",
      type: "js",
      is_global: true,
      capabilities: [{ kind: "cache", name: "orders:all", detail: "op=read" }],
      properties: [],
      methods: ["+get(key)"]
    }], []);
    assert.ok(mmd.indexOf("────────────────────────") === -1, mmd);
  });

  it("--no-detail leaves members out of the boxes but keeps the classes", function () {
    var mmd = run(["--no-detail"]);
    assert.ok(mmd.indexOf('File_a_js["a.js"]') !== -1, mmd);
    assert.ok(mmd.indexOf('["Foo"]') !== -1, mmd);
    assert.ok(mmd.indexOf("+hello()") === -1, mmd);
    assert.ok(mmd.indexOf("+counter") === -1, mmd);
  });

  it("groups classes by folder and keeps root files outside any namespace", function () {
    var root = fs.mkdtempSync(path.join(os.tmpdir(), "wavi-ns-"));
    var site = path.join(root, "site");
    fs.mkdirSync(path.join(site, "lib", "router"), { recursive: true });
    fs.writeFileSync(path.join(site, "index.js"), "require('./lib/router/route.js');");
    fs.writeFileSync(path.join(site, "lib", "router", "route.js"), "function route() {}");
    var out = path.join(root, "out", "architecture.mmd");
    var result = cp.spawnSync(process.execPath, [BIN, site, out, "--no-cache"], { encoding: "utf8" });
    assert.strictEqual(result.status, 0, result.stderr);
    var mmd = fs.readFileSync(out, "utf8");
    assert.ok(mmd.indexOf("namespace dir_lib_router {") !== -1, mmd);
    assert.ok(mmd.indexOf('class File_index_js["index.js"] {') !== -1, mmd);
    var block = mmd.slice(mmd.indexOf("namespace dir_lib_router {"));
    block = block.slice(0, block.indexOf("\n    }"));
    assert.ok(block.indexOf('["lib/router/route.js"]') !== -1, block);
    assert.ok(block.indexOf('["index.js"]') === -1, block);
  });

  it("--by-folder writes one diagram per folder, with the neighbours of that folder", function () {
    var root = fs.mkdtempSync(path.join(os.tmpdir(), "wavi-byf-"));
    var site = path.join(root, "site");
    fs.mkdirSync(path.join(site, "lib", "router"), { recursive: true });
    fs.writeFileSync(path.join(site, "index.js"), "require('./lib/router/route.js');");
    fs.writeFileSync(path.join(site, "lib", "router", "route.js"), "function route() {}");
    var out = path.join(root, "out", "architecture.mmd");
    var result = cp.spawnSync(process.execPath, [BIN, site, out, "--no-cache", "--by-folder"], { encoding: "utf8" });
    assert.strictEqual(result.status, 0, result.stderr);
    var dir = path.join(root, "out", "architecture-folders");
    var routerMmd = fs.readFileSync(path.join(dir, "lib__router.mmd"), "utf8");
    var rootMmd = fs.readFileSync(path.join(dir, "_root.mmd"), "utf8");
    assert.ok(routerMmd.indexOf('["lib/router/route.js"]') !== -1, routerMmd);
    assert.ok(routerMmd.indexOf('["index.js"]') !== -1, "neighbour missing:\n" + routerMmd);
    assert.ok(rootMmd.indexOf('["index.js"]') !== -1, rootMmd);
    assert.ok(rootMmd.indexOf("route.js") !== -1, "neighbour missing:\n" + rootMmd);
    var index = fs.readFileSync(path.join(dir, "index.md"), "utf8");
    assert.ok(index.indexOf("[lib__router.mmd](lib__router.mmd)") !== -1, index);
    assert.ok(fs.existsSync(path.join(dir, "lib__router.mmd")));
  });

  it("--text writes a folder tree with members and a relations list", function () {
    var root = fs.mkdtempSync(path.join(os.tmpdir(), "wavi-text-"));
    var site = path.join(root, "site");
    fs.mkdirSync(path.join(site, "lib"), { recursive: true });
    fs.writeFileSync(path.join(site, "index.js"), "require('./lib/util.js');");
    fs.writeFileSync(path.join(site, "lib", "util.js"), "function helper() {}");
    var out = path.join(root, "out", "architecture.mmd");
    var result = cp.spawnSync(process.execPath, [BIN, site, out, "--no-cache", "--no-svg", "--text"], { encoding: "utf8" });
    assert.strictEqual(result.status, 0, result.stderr);
    var txt = fs.readFileSync(path.join(root, "out", "architecture.txt"), "utf8");
    assert.ok(txt.indexOf("lib/") !== -1, txt);
    assert.ok(txt.indexOf("util.js [JS]") !== -1, txt);
    assert.ok(txt.indexOf("+helper()") !== -1, txt);
    assert.ok(txt.indexOf("index.js --> lib/util.js  (jsImport)") !== -1, txt);
  });

  it("--no-svg writes the .mmd and .html but no .svg", function () {
    var root = fs.mkdtempSync(path.join(os.tmpdir(), "wavi-nosvg-"));
    var site = path.join(root, "site");
    fs.mkdirSync(site);
    fs.writeFileSync(path.join(site, "a.js"), "function a() {}");
    var out = path.join(root, "out", "architecture.mmd");
    var result = cp.spawnSync(process.execPath, [BIN, site, out, "--no-cache", "--no-svg", "--html"], { encoding: "utf8" });
    assert.strictEqual(result.status, 0, result.stderr);
    assert.ok(fs.existsSync(out));
    assert.ok(fs.existsSync(path.join(root, "out", "architecture.html")));
    assert.ok(!fs.existsSync(path.join(root, "out", "architecture.svg")));
  });

  it("--detail draws properties and methods", function () {
    var mmd = run(["--detail"]);
    assert.ok(mmd.indexOf("+hello()") !== -1, mmd);
    assert.ok(mmd.indexOf("+counter") !== -1, mmd);
  });
});
