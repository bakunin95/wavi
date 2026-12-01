"use strict";
var assert = require("assert");
var cp = require("child_process");
var fs = require("fs");
var os = require("os");
var path = require("path");

var BIN = path.resolve(__dirname, "..", "bin", "wavi");
var PLUGIN_SRC =
  'module.exports = { name: "xyz", extensions: ["xyz"], parse: function (entry, api) { ' +
  'var key = api.addClass({ name: "FromPlugin", fill: "white", type: "xyz", cluster: entry.cluster, ' +
  'is_global: false, properties: ["hello"], methods: [] }); ' +
  'api.addRelation({ from: entry.key, to: key, relationship: "composition" }); } };\n';

var roots = [];

function makeFixture() {
  var root = fs.mkdtempSync(path.join(os.tmpdir(), "wavi-cli-"));
  roots.push(root);
  var site = path.join(root, "site");
  fs.mkdirSync(site);
  fs.mkdirSync(path.join(root, "plugins"));
  fs.writeFileSync(path.join(site, "thing.xyz"), "hello");
  fs.writeFileSync(
    path.join(site, "wavi.config.json"),
    JSON.stringify({ extensions: ["js", "html", "css", "xyz"], plugins: ["../plugins/xyz-plugin.js"] })
  );
  fs.writeFileSync(path.join(root, "plugins", "xyz-plugin.js"), PLUGIN_SRC);
  return { root: root, site: site, plugin: path.join(root, "plugins", "xyz-plugin.js") };
}

function wavi(args) {
  return cp.spawnSync(process.execPath, [BIN].concat(args), { encoding: "utf8" });
}

describe("cli", function () {
  this.timeout(60000);

  after(function () {
    roots.forEach(function (r) {
      fs.rmSync(r, { recursive: true, force: true });
    });
  });

  it("loads plugins from config", function () {
    var f = makeFixture();
    var out = path.join(f.root, "out", "wavi.mmd");
    var r = wavi([f.site, out, "--no-cache"]);
    assert.strictEqual(r.status, 0, r.stderr);
    assert.ok(fs.readFileSync(out, "utf8").indexOf("FromPlugin") !== -1);
  });

  it("honours config extensions without --extensions", function () {
    var f = makeFixture();
    var out = path.join(f.root, "out", "wavi.mmd");
    var r = wavi([f.site, out, "--no-cache"]);
    assert.strictEqual(r.status, 0, r.stderr);
    var text = fs.readFileSync(out, "utf8");
    assert.ok(text.indexOf("thing.xyz") !== -1 || text.indexOf("FromPlugin") !== -1);
  });

  describe("--check", function () {
    it("exits 0 when up to date", function () {
      var f = makeFixture();
      var out = path.join(f.root, "docs", "architecture.mmd");
      assert.strictEqual(wavi([f.site, out, "--no-cache"]).status, 0);
      var r = wavi([f.site, out, "--no-cache", "--check"]);
      assert.strictEqual(r.status, 0, r.stderr);
      assert.ok(/up to date/.test(r.stdout + r.stderr));
    });

    it("exits 1 when out of date", function () {
      var f = makeFixture();
      var out = path.join(f.root, "docs", "architecture.mmd");
      assert.strictEqual(wavi([f.site, out, "--no-cache"]).status, 0);
      fs.writeFileSync(path.join(f.site, "other.xyz"), "new file");
      var r = wavi([f.site, out, "--no-cache", "--check"]);
      assert.strictEqual(r.status, 1);
      assert.ok(/out of date/.test(r.stderr), r.stderr);
    });

    it("exits 1 when the .mmd does not exist", function () {
      var f = makeFixture();
      var out = path.join(f.root, "docs", "missing.mmd");
      var r = wavi([f.site, out, "--no-cache", "--check"]);
      assert.strictEqual(r.status, 1);
      assert.ok(/does not exist/.test(r.stderr), r.stderr);
    });
  });

  it("creates the output folder", function () {
    var f = makeFixture();
    var out = path.join(f.root, "docs", "nested", "architecture.mmd");
    var r = wavi([f.site, out, "--no-cache"]);
    assert.strictEqual(r.status, 0, r.stderr);
    assert.ok(fs.existsSync(out));
    assert.ok(fs.existsSync(path.join(path.dirname(out), "data.json")));
  });

  it("reuses the cache and invalidates it when a plugin changes", function () {
    var f = makeFixture();
    var out = path.join(f.root, "out", "wavi.mmd");
    assert.strictEqual(wavi([f.site, out]).status, 0);
    var second = wavi([f.site, out]);
    assert.strictEqual(second.status, 0, second.stderr);
    assert.ok(second.stdout.indexOf("Cache: no changes since last run") !== -1, second.stdout);

    fs.appendFileSync(f.plugin, "// touched\n");
    var third = wavi([f.site, out]);
    assert.strictEqual(third.status, 0, third.stderr);
    assert.ok(third.stdout.indexOf("Cache: no changes") === -1, third.stdout);
    assert.ok(fs.readFileSync(out, "utf8").indexOf("FromPlugin") !== -1);
  });
});
