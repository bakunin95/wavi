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

  it("does not call a folder named api/ a server without evidence", function () {
    // The Cheerio case: api/forms.js is a DOM helper, not a server.
    assert.strictEqual(clusters.roleOf({ file: "api/forms.js", type: "js", capabilities: [] }), "core");
    assert.strictEqual(clusters.roleOf({
      file: "src/api/users.js", type: "js", capabilities: [{ kind: "route", name: "GET /users" }]
    }), "api");
    assert.strictEqual(clusters.roleOf({ file: "server/auth.js", type: "js", capabilities: [] }), "api");
    var group = chain("api", 3);
    var model = clusters.analyse(group.files, group.edges);
    assert.strictEqual(model.clusters.length, 1);
    assert.strictEqual(model.clusters[0].name, "API");
    assert.strictEqual(model.clusters[0].role, "core");
    group.files.forEach(function (f) { f.capabilities = [{ kind: "route", name: "GET /x" }]; });
    var withRoutes = clusters.analyse(group.files, group.edges);
    assert.strictEqual(withRoutes.clusters[0].role, "api");
  });
});

describe("cluster overrides", function () {
  function twoChains() {
    var alpha = chain("alpha", 4);
    var beta = chain("beta", 4);
    return {
      classes: alpha.files.concat(beta.files),
      edges: alpha.edges.concat(beta.edges),
      files: alpha.files.concat(beta.files).map(function (f) { return f.file; }).sort()
    };
  }

  function allFiles(model) {
    var out = [];
    model.clusters.forEach(function (c) { out = out.concat(c.files); });
    return out.sort();
  }

  function byName(model, name) {
    return model.clusters.filter(function (c) { return c.name === name; })[0];
  }

  it("carves matching files into a new cluster and recomputes the rest", function () {
    var fixture = twoChains();
    var model = clusters.analyse(fixture.classes, fixture.edges, {
      clusters: { overrides: [{ name: "Checkout", include: ["alpha/file0.js", "beta/file0.js"] }] }
    });
    assert.strictEqual(model.clusters.length, 3);
    var checkout = byName(model, "Checkout");
    assert.ok(checkout, "expected a Checkout cluster");
    assert.deepStrictEqual(checkout.files, ["alpha/file0.js", "beta/file0.js"]);
    assert.strictEqual(checkout.source, "override");
    assert.deepStrictEqual(allFiles(model), fixture.files, "every file exactly once");
    assert.strictEqual(byName(model, "Alpha").files.length, 3);
    assert.strictEqual(byName(model, "Alpha").internalEdges, 3, "3 files fully connected = 3 edges");
    assert.strictEqual(model.overrides.applied, 1);
    assert.deepStrictEqual(model.overrides.warnings, []);
    var markdown = clusters.renderMarkdown(model);
    assert.ok(markdown.indexOf("[override]") >= 0);
    assert.ok(markdown.indexOf("1 regrouping override") >= 0);
  });

  it("renames a cluster by its auto name", function () {
    var fixture = twoChains();
    var model = clusters.analyse(fixture.classes, fixture.edges, {
      clusters: { overrides: [{ from: "Alpha", name: "Billing" }] }
    });
    assert.ok(byName(model, "Billing"), "expected the renamed cluster");
    assert.deepStrictEqual(byName(model, "Billing").files.sort(), ["alpha/file0.js", "alpha/file1.js", "alpha/file2.js", "alpha/file3.js"]);
    assert.strictEqual(byName(model, "Alpha"), undefined);
    assert.strictEqual(byName(model, "Beta").files.length, 4);
    assert.strictEqual(model.overrides.applied, 1);
    assert.deepStrictEqual(allFiles(model), fixture.files);
  });

  it("moves matching files into a named cluster", function () {
    var fixture = twoChains();
    var model = clusters.analyse(fixture.classes, fixture.edges, {
      clusters: { overrides: [{ from: "Beta", include: ["alpha/file2.js"] }] }
    });
    assert.strictEqual(byName(model, "Beta").files.length, 5);
    assert.ok(byName(model, "Beta").files.indexOf("alpha/file2.js") >= 0);
    assert.strictEqual(byName(model, "Alpha").files.length, 3);
    assert.strictEqual(model.overrides.applied, 1);
    assert.deepStrictEqual(allFiles(model), fixture.files);
  });

  it("honours exclude, and the first override wins", function () {
    var fixture = twoChains();
    var model = clusters.analyse(fixture.classes, fixture.edges, {
      clusters: { overrides: [
        { name: "Checkout", include: ["alpha/**"], exclude: ["alpha/file0.js"] },
        { name: "Other", include: ["alpha/file1.js"] }
      ] }
    });
    assert.deepStrictEqual(byName(model, "Checkout").files, ["alpha/file1.js", "alpha/file2.js", "alpha/file3.js"]);
    assert.strictEqual(byName(model, "Other"), undefined, "file1 was already claimed by Checkout");
    // The one file left behind is its own cluster, named after the file.
    assert.deepStrictEqual(byName(model, "File0").files, ["alpha/file0.js"]);
    assert.strictEqual(model.overrides.applied, 1);
    assert.strictEqual(model.overrides.warnings.length, 1);
    assert.ok(model.overrides.warnings[0].indexOf("Other") >= 0);
  });

  it("warns instead of failing on bad overrides", function () {
    assert.deepStrictEqual(clusters.parseOverrides(null), { overrides: [], warnings: [] });
    assert.deepStrictEqual(clusters.parseOverrides({}), { overrides: [], warnings: [] });
    var notArray = clusters.parseOverrides({ overrides: "nope" });
    assert.strictEqual(notArray.overrides.length, 0);
    assert.strictEqual(notArray.warnings.length, 1);
    var noName = clusters.parseOverrides({ overrides: [{ include: ["a.js"] }] });
    assert.strictEqual(noName.overrides.length, 0);
    assert.strictEqual(noName.warnings.length, 1);
    var renameNothing = clusters.parseOverrides({ overrides: [{ from: "Alpha" }] });
    assert.strictEqual(renameNothing.overrides.length, 0);
    assert.strictEqual(renameNothing.warnings.length, 1);

    var fixture = twoChains();
    var model = clusters.analyse(fixture.classes, fixture.edges, {
      clusters: { overrides: [{ from: "Nope", name: "X" }] }
    });
    assert.strictEqual(model.clusters.length, 2);
    assert.strictEqual(model.overrides.applied, 0);
    assert.strictEqual(model.overrides.warnings.length, 1);
    assert.deepStrictEqual(allFiles(model), fixture.files);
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
