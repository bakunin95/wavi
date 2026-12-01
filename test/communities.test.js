"use strict";
var assert = require("assert");
var communities = require("../src/lib/communities");
var folderDiagrams = require("../src/lib/folderDiagrams");

/** Two groups of files that import each other inside the group only. */
function twoClusters(size) {
  var classes = [];
  var relations = [];
  var key = 0;
  ["left", "right"].forEach(function (side) {
    var first = key;
    for (var i = 0; i < size; i++) {
      classes.push({ key: key, name: side + i + ".js", file: "lib/" + side + i + ".js", is_global: true });
      key++;
    }
    for (var a = first; a < key; a++) {
      for (var b = a + 1; b < key; b++) {
        relations.push({ from: a, to: b, relationship: "jsImport" });
      }
    }
  });
  return { classes: classes, relations: relations };
}

describe("communities", function () {
  it("separates two groups that only link within themselves", function () {
    var g = twoClusters(6);
    var nodes = g.classes.map(function (c) { return { id: c.key, sort: c.file }; });
    var groups = communities.groupCommunities(communities.detectCommunities(nodes, g.relations), nodes, g.relations);
    assert.strictEqual(groups.length, 2);
    assert.strictEqual(groups[0].members.length, 6);
    groups.forEach(function (grp) {
      var sides = grp.members.map(function (m) { return g.classes[Number(m)].file.split("/")[1][0]; });
      assert.ok(sides.every(function (s) { return s === sides[0]; }), "mixed group: " + sides.join(""));
    });
  });

  it("is deterministic", function () {
    var g = twoClusters(7);
    var nodes = g.classes.map(function (c) { return { id: c.key, sort: c.file }; });
    var first = JSON.stringify(communities.detectCommunities(nodes, g.relations));
    var second = JSON.stringify(communities.detectCommunities(nodes.slice().reverse(), g.relations.slice().reverse()));
    assert.strictEqual(first, second);
  });

  it("a large folder is planned as communities, a small one as a single diagram", function () {
    var big = twoClusters(folderDiagrams.SPLIT_LIMIT / 2 + 1);
    var plan = folderDiagrams.planFolder("lib", big.classes, big.relations);
    assert.ok(plan.length >= 2, "expected a split, got " + plan.length + " diagram(s)");

    var small = twoClusters(3);
    assert.strictEqual(folderDiagrams.planFolder("lib", small.classes, small.relations).length, 1);
  });

  it("puts index files in their own diagram instead of joining a community", function () {
    var g = twoClusters(folderDiagrams.SPLIT_LIMIT / 2 + 1);
    var barrelKey = g.classes.length;
    g.classes.push({ key: barrelKey, name: "lib/index.js", file: "lib/index.js", is_global: true });
    g.classes.forEach(function (c) {
      if (c.key !== barrelKey) g.relations.push({ from: barrelKey, to: c.key, relationship: "jsImport" });
    });
    var plan = folderDiagrams.planFolder("lib", g.classes, g.relations);
    var index = plan.filter(function (p) { return p.suffix === "index"; })[0];
    assert.ok(index, "no index diagram");
    assert.deepStrictEqual(Object.keys(index.inside), [String(barrelKey)]);
    plan.forEach(function (p) {
      if (p.suffix !== "index") assert.ok(!p.inside[String(barrelKey)], "barrel leaked into " + p.suffix);
    });
  });
});
