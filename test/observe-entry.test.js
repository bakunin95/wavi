"use strict";
// Entry-point resolution for `wavi observe`: scripts.start/dev, main, bin,
// conventional names, TypeScript, and app arguments.
var assert = require("assert");
var fs = require("fs");
var os = require("os");
var path = require("path");

var entryLib = require("../src/lib/observe/entry");

function makeApp(files, pkg) {
  var dir = fs.mkdtempSync(path.join(os.tmpdir(), "wavi-entry-test-"));
  Object.keys(files).forEach(function (rel) {
    var full = path.join(dir, rel);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, files[rel], "utf8");
  });
  fs.writeFileSync(path.join(dir, "package.json"), JSON.stringify(pkg || {}), "utf8");
  return dir;
}

describe("observe entry resolution", function () {
  it("takes the entry from scripts.start", function () {
    var dir = makeApp({ "server.js": "" }, { scripts: { start: "node server.js" } });
    var r = entryLib.resolveObserveEntry(dir, JSON.parse(fs.readFileSync(path.join(dir, "package.json"), "utf8")));
    assert.strictEqual(r.entry, path.join(dir, "server.js"));
    assert.deepStrictEqual(r.args, []);
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("parses flags and takes the trailing args from the script", function () {
    var dir = makeApp({ "src/bin.ts": "" }, {
      scripts: { dev: "node --watch --experimental-strip-types src/bin.ts fixtures/db.json" }
    });
    var r = entryLib.resolveObserveEntry(dir, JSON.parse(fs.readFileSync(path.join(dir, "package.json"), "utf8")));
    assert.strictEqual(r.entry, path.join(dir, "src/bin.ts"));
    assert.deepStrictEqual(r.args, ["fixtures/db.json"]);
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("falls back to scripts.dev, then main, then bin", function () {
    var dir = makeApp({ "src/app.ts": "", "lib/bin.js": "" }, {
      scripts: { dev: "node src/app.ts" },
      main: "lib/bin.js",
      bin: "lib/bin.js"
    });
    var pkg = JSON.parse(fs.readFileSync(path.join(dir, "package.json"), "utf8"));
    assert.strictEqual(entryLib.resolveObserveEntry(dir, pkg).entry, path.join(dir, "src/app.ts"));
    delete pkg.scripts.dev;
    assert.strictEqual(entryLib.resolveObserveEntry(dir, pkg).entry, path.join(dir, "lib/bin.js"));
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("reads the bin object form", function () {
    var dir = makeApp({ "lib/cli.js": "" }, { bin: { myapp: "lib/cli.js" } });
    var pkg = JSON.parse(fs.readFileSync(path.join(dir, "package.json"), "utf8"));
    assert.strictEqual(entryLib.resolveObserveEntry(dir, pkg).entry, path.join(dir, "lib/cli.js"));
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("finds conventional .ts names when nothing is declared", function () {
    var dir = makeApp({ "src/bin.ts": "" }, {});
    var pkg = JSON.parse(fs.readFileSync(path.join(dir, "package.json"), "utf8"));
    assert.strictEqual(entryLib.resolveObserveEntry(dir, pkg).entry, path.join(dir, "src/bin.ts"));
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("skips value-flag arguments when looking for the entry", function () {
    var dir = makeApp({ "setup.js": "", "server.js": "" }, { scripts: { start: "node -r ./setup.js server.js" } });
    var pkg = JSON.parse(fs.readFileSync(path.join(dir, "package.json"), "utf8"));
    assert.strictEqual(entryLib.resolveObserveEntry(dir, pkg).entry, path.join(dir, "server.js"));
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("appends -- args after script args", function () {
    var dir = makeApp({ "server.js": "" }, { scripts: { start: "node server.js data.json" } });
    var pkg = JSON.parse(fs.readFileSync(path.join(dir, "package.json"), "utf8"));
    var r = entryLib.resolveObserveEntry(dir, pkg, ["--port", "4000"]);
    assert.deepStrictEqual(r.args, ["data.json", "--port", "4000"]);
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("returns null when nothing can start the app", function () {
    var dir = makeApp({}, { scripts: { start: "node missing.js" } });
    var pkg = JSON.parse(fs.readFileSync(path.join(dir, "package.json"), "utf8"));
    assert.strictEqual(entryLib.resolveObserveEntry(dir, pkg), null);
    fs.rmSync(dir, { recursive: true, force: true });
  });
});
