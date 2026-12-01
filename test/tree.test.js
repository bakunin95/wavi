"use strict";
var assert = require("assert");
var tree = require("../src/lib/tree");

var ROOT = "D:/site";

var classes = [
  { key: 0, name: "d:/site/index.html", is_global: true, type: "html" },
  { key: 1, name: "d:/site/js/app.js", is_global: true, type: "js" },
  { key: 2, name: "d:/site/css/main.css", is_global: true, type: "css" },
  { key: 3, name: "body", file: "d:/site/index.html", type: "html", properties: ["+x"], methods: [] },
  { key: 4, name: "run", file: "d:/site/js/app.js", type: "function", properties: [], methods: ["+run()"] },
  { key: 5, name: "init", file: "d:/site/js/app.js", type: "function", properties: [], methods: ["+init()"] }
];

var relations = [
  { from: 0, to: 1, relationship: "script" },
  { from: 3, to: 4, relationship: "composition" }
];

describe("tree model", function () {
  it("nests files under folders relative to the analysed root", function () {
    var t = tree.buildTree(classes, relations, ROOT);
    assert.deepStrictEqual(t.root.files.map(function (f) { return f.name; }), ["index.html"]);
    assert.deepStrictEqual(t.root.folders.map(function (f) { return f.name; }), ["css", "js"]);
    assert.strictEqual(t.root.folders[1].path, "js");
    assert.strictEqual(t.root.folders[1].files[0].path, "js/app.js");
  });

  it("puts members under their file and keeps the file record key", function () {
    var t = tree.buildTree(classes, relations, ROOT);
    var app = t.root.folders[1].files[0];
    assert.strictEqual(app.key, 1);
    assert.deepStrictEqual(app.members.map(function (m) { return m.name; }), ["init", "run"]);
    assert.strictEqual(t.root.files[0].members[0].name, "body");
  });

  it("keeps every class exactly once", function () {
    var t = tree.buildTree(classes, relations, ROOT);
    var count = 0;
    (function walk(folder) {
      folder.files.forEach(function (f) { count += 1 + f.members.length; });
      folder.folders.forEach(walk);
    })(t.root);
    assert.strictEqual(count, classes.length);
  });

  it("turns relations into edges with file paths", function () {
    var t = tree.buildTree(classes, relations, ROOT);
    assert.deepStrictEqual(t.relations[0], { from: 0, to: 1, relationship: "script", fromPath: "index.html", toPath: "js/app.js" });
    assert.strictEqual(t.relations[1].toPath, "js/app.js");
  });

  it("does not depend on input order", function () {
    var a = tree.buildTree(classes, relations, ROOT);
    var b = tree.buildTree(classes.slice().reverse(), relations.slice().reverse(), ROOT);
    assert.deepStrictEqual(b.root, a.root);
  });
});
