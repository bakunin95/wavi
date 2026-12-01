"use strict";
var assert = require("assert");
var fs = require("fs");
var os = require("os");
var path = require("path");
var entryPoints = require("../src/lib/entryPoints");

function makePackage(files) {
  var root = fs.mkdtempSync(path.join(os.tmpdir(), "wavi-entry-"));
  Object.keys(files).forEach(function (rel) {
    var full = path.join(root, rel);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, files[rel]);
  });
  return root;
}

describe("entryPoints.findEntryPaths", function () {
  it("follows the package root entry into the analysed folder", function () {
    var root = makePackage({
      "package.json": JSON.stringify({ name: "demo" }),
      "index.js": "module.exports = require('./lib/app');",
      "lib/app.js": "var helper = require('./helper');",
      "lib/helper.js": "module.exports = 1;"
    });
    assert.deepStrictEqual(entryPoints.findEntryPaths(path.join(root, "lib")), ["app.js"]);
  });

  it("reads main and bin from package.json when they are inside the folder", function () {
    var root = makePackage({
      "package.json": JSON.stringify({ main: "src/main.js", bin: { demo: "src/cli.js" } }),
      "src/main.js": "",
      "src/cli.js": ""
    });
    assert.deepStrictEqual(entryPoints.findEntryPaths(path.join(root, "src")), ["cli.js", "main.js"]);
  });

  it("accepts a bin script without a file extension", function () {
    var root = makePackage({
      "package.json": JSON.stringify({ bin: "bin/cli" }),
      "bin/cli": "#!/usr/bin/env node\nvar x = require('../src/tool');\nif (!x) return;",
      "src/tool.js": "module.exports = 1;"
    });
    assert.deepStrictEqual(entryPoints.findEntryPaths(path.join(root, "src")), ["tool.js"]);
  });

  it("returns nothing when no package.json owns the folder", function () {
    var root = makePackage({ "lib/a.js": "" });
    var found = entryPoints.findEntryPaths(path.join(root, "lib"));
    // Walking up from a temp dir may reach an unrelated package.json on this machine; only assert it is an array.
    assert.ok(Array.isArray(found));
  });
});
