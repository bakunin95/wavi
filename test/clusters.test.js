"use strict";
var assert = require("assert");
var clusters = require("../src/lib/clusters");
var communities = require("../src/lib/communities");

var nextKey = 0;

function file(path, extra) {
  var extension = String(path).split(".").pop();
  return Object.assign({
    key: nextKey++,
    name: path,
    displayName: path,
    file: path,
    type: extension,
    is_global: true,
    properties: [],
    methods: [],
    capabilities: []
  }, extra || {});
}

function member(path, name) {
  return {
    key: nextKey++,
    name: name,
    file: path,
    type: "function",
    is_global: false,
    properties: [],
    methods: [],
    capabilities: []
  };
}

function link(from, to, relationship) {
  return { from: from.key, to: to.key, relationship: relationship || "jsImport" };
}

/** N files in one folder, all importing each other: an unambiguous single module. */
function chain(folder, count, prefix) {
  var files = [];
  for (var i = 0; i < count; i++) files.push(file(folder + "/" + (prefix || "file") + i + ".js"));
  var edges = [];
  for (var a = 0; a < files.length; a++) {
    for (var b = a + 1; b < files.length; b++) edges.push(link(files[a], files[b]));
  }
  return { files: files, edges: edges };
}

describe("semantic clusters", function () {
  it("collapses members into their file and ignores composition", function () {
    var a = file("lib/a.js");
    var b = file("lib/b.js");
    var fn = member("lib/a.js", "run");
    var graph = clusters.buildFileGraph(
      [a, b, fn],
      [link(a, fn, "composition"), { from: a.key, to: b.key, relationship: "jsImport" }]
    );
    assert.deepStrictEqual(graph.nodes.map(function (n) { return n.file; }), ["lib/a.js", "lib/b.js"]);
    assert.strictEqual(graph.edges.length, 1);
    assert.strictEqual(graph.edges[0].from, "lib/a.js");
    assert.strictEqual(graph.edges[0].to, "lib/b.js");
  });

  it("groups files by imports rather than folders", function () {
    var alpha = chain("alpha", 4);
    var beta = chain("beta", 4);
    var model = clusters.analyse(alpha.files.concat(beta.files), alpha.edges.concat(beta.edges));
    assert.strictEqual(model.clusters.length, 2);
    model.clusters.forEach(function (cluster) {
      var folders = cluster.folders;
      assert.strictEqual(folders.length, 1, "cluster should live in one folder: " + folders.join(","));
      assert.ok(cluster.files.every(function (f) { return f.indexOf(folders[0] + "/") === 0; }));
    });
    assert.strictEqual(model.summary.cycles, 0);
  });

  it("reports a file that nothing imports as an entry point", function () {
    var root = file("index.js");
    var a = file("lib/a.js");
    var b = file("lib/b.js");
    var model = clusters.analyse([root, a, b], [link(root, a), link(a, b)]);
    assert.ok(model.entryPoints.some(function (entry) { return entry.file === "index.js"; }));
  });

  it("reports a file imported from three clusters as shared", function () {
    var shared = file("lib/shared.js");
    var config = file("lib/config.js");
    var classes = [shared, config];
    var edges = [link(shared, config)];
    ["alpha", "beta", "gamma"].forEach(function (name) {
      var group = chain(name, 3);
      classes = classes.concat(group.files);
      edges = edges.concat(group.edges);
      edges.push(link(group.files[0], shared));
    });
    var model = clusters.analyse(classes, edges);
    var sharedItem = model.shared.filter(function (item) { return item.file === "lib/shared.js"; })[0];
    assert.ok(sharedItem, "shared.js should be reported as shared");
    assert.strictEqual(sharedItem.importedBy.length, 3);
  });

  it("finds an import cycle", function () {
    var a = file("lib/a.js");
    var b = file("lib/b.js");
    var model = clusters.analyse([a, b], [link(a, b), link(b, a)]);
    assert.strictEqual(model.cycles.length, 1);
    assert.deepStrictEqual(model.cycles[0], ["lib/a.js", "lib/b.js"]);
  });

  it("reports a cluster that spans folders", function () {
    var a = file("lib/a.js");
    var b = file("parsers/b.js");
    var c = file("parsers/c.js");
    var model = clusters.analyse([a, b, c], [link(a, b), link(b, c)]);
    assert.strictEqual(model.spans.length, 1);
    assert.deepStrictEqual(model.spans[0].folders, ["lib", "parsers"]);
  });

  it("is deterministic for any input order", function () {
    var alpha = chain("alpha", 5);
    var beta = chain("beta", 5);
    var shared = file("lib/shared.js");
    var classes = alpha.files.concat(beta.files, [shared]);
    var edges = alpha.edges.concat(beta.edges, [
      link(alpha.files[0], shared),
      link(beta.files[0], shared)
    ]);

    var first = JSON.stringify(clusters.analyse(classes, edges));
    var second = JSON.stringify(clusters.analyse(classes.slice().reverse(), edges.slice().reverse()));
    assert.strictEqual(first, second);
  });

  it("names a cluster from its folder, not from a filename", function () {
    var group = chain("billing", 3);
    var model = clusters.analyse(group.files, group.edges);
    assert.strictEqual(model.clusters[0].name, "Billing");
  });

  it("renders a diagram with one subgraph per cluster and a Markdown report", function () {
    var alpha = chain("alpha", 3);
    var beta = chain("beta", 3);
    var model = clusters.analyse(alpha.files.concat(beta.files), alpha.edges.concat(beta.edges));
    var diagram = clusters.renderDiagram(model);
    var markdown = clusters.renderMarkdown(model);

    assert.ok(diagram.indexOf("flowchart LR") >= 0);
    assert.strictEqual((diagram.match(/subgraph /g) || []).length, model.clusters.length);
    assert.ok(markdown.indexOf("# Semantic clusters") === 0);
    assert.ok(markdown.indexOf("## Summary") >= 0);
    assert.ok(markdown.indexOf("## Folder vs cluster") >= 0);
    assert.ok(markdown.indexOf("alpha/file0.js") >= 0);
  });

  it("classifies files by path and behaviour", function () {
    assert.strictEqual(clusters.roleOf({ file: "test/app.test.js", type: "js", capabilities: [] }), "tests");
    assert.strictEqual(clusters.roleOf({ file: "migrations/001.sql", type: "sql", capabilities: [] }), "schema");
    assert.strictEqual(clusters.roleOf({ file: "styles/app.css", type: "css", capabilities: [] }), "styles");
    assert.strictEqual(clusters.roleOf({ file: "pages/index.html", type: "html", capabilities: [] }), "pages");
    assert.strictEqual(clusters.roleOf({ file: "src/db/users.js", type: "js", capabilities: [] }), "data");
    assert.strictEqual(clusters.roleOf({
      file: "src/handler.js", type: "js", capabilities: [{ kind: "network", name: "fetch" }]
    }), "api");
  });
});

describe("communities", function () {
  it("detects two disconnected groups", function () {
    var nodes = ["a", "b", "c", "d"].map(function (id) { return { id: id, sort: id }; });
    var edges = [
      { from: "a", to: "b" }, { from: "b", to: "a" },
      { from: "c", to: "d" }, { from: "d", to: "c" }
    ];
    var com = communities.detectCommunities(nodes, edges);
    assert.strictEqual(com.a, com.b);
    assert.strictEqual(com.c, com.d);
    assert.notStrictEqual(com.a, com.c);
  });

  it("folds a one-file group into the group it links to", function () {
    var nodes = ["a", "b", "c", "d"].map(function (id) { return { id: id, sort: id }; });
    var com = { a: "a", b: "a", c: "c", d: "d" };
    var edges = [{ from: "c", to: "a" }, { from: "d", to: "a" }];
    var folded = communities.mergeSmall(com, nodes, edges, 2);
    assert.strictEqual(folded.c, folded.a);
    assert.strictEqual(folded.d, folded.a);
  });

  it("splits a community whose members are not connected", function () {
    var nodes = ["a", "b", "c", "d"].map(function (id) { return { id: id, sort: id }; });
    var split = communities.splitDisconnected({ a: "g", b: "g", c: "g", d: "g" },
      nodes, [{ from: "a", to: "b" }, { from: "c", to: "d" }]);
    assert.strictEqual(split.a, split.b);
    assert.strictEqual(split.c, split.d);
    assert.notStrictEqual(split.a, split.c);
  });

  it("scores a clean split above zero and a single community at zero", function () {
    var nodes = ["a", "b", "c", "d"].map(function (id) { return { id: id, sort: id }; });
    var edges = [{ from: "a", to: "b" }, { from: "c", to: "d" }];
    assert.ok(communities.modularity({ a: "a", b: "a", c: "c", d: "c" }, ["a", "b", "c", "d"], edges) > 0);
    assert.strictEqual(communities.modularity({ a: "x", b: "x", c: "x", d: "x" }, ["a", "b", "c", "d"], edges), 0);
  });
});
