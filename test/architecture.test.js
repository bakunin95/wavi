"use strict";
// --architecture: one node per file, grouped by folder, plain-English edges, each node listing the file's functions.
var assert = require("assert");
var cp = require("child_process");
var fs = require("fs");
var os = require("os");
var path = require("path");

var view = require("../src/lib/architectureView");
var BIN = path.resolve(__dirname, "..", "bin", "wavi");

function fileClass(key, file, type, caps, members) {
  var cls = { key: key, is_global: true, file: file, name: file, type: type, capabilities: caps || [] };
  if (members) {
    cls.methods = members.methods || [];
    cls.properties = members.properties || [];
  }
  return cls;
}

function model() {
  var classes = [
    fileClass(0, "index.js", "js"),
    fileClass(1, "lib/util.js", "js"),
    fileClass(2, "lib/router.js", "js"),
    // A member inside lib/util.js: drawn in the classDiagram, hidden here.
    { key: 3, is_global: false, file: "lib/util.js", name: "Foo", type: "function", capabilities: [] },
    fileClass(4, "style.css", "css")
  ];
  var relations = [
    { from: 0, to: 1, relationship: "jsImport" },
    { from: 1, to: 2, relationship: "jsImport" },
    // Member edge lifts to its owning file (lib/util.js -> lib/router.js) and de-duplicates.
    { from: 3, to: 2, relationship: "jsImport" },
    { from: 1, to: 1, relationship: "jsImport" },
    { from: 1, to: 3, relationship: "composition" },
    { from: 0, to: 4, relationship: "htmlToCss" }
  ];
  return { classes: classes, relations: relations };
}

describe("architecture view", function () {
  this.timeout(60000);

  it("draws one node per file, grouped by folder, with plain-English edges", function () {
    var m = model();
    var text = view.createArchitectureDiagram(m.classes, m.relations, {});
    assert.ok(text.indexOf("flowchart LR") !== -1, text);
    assert.ok(text.indexOf('subgraph group_lib["lib"]') !== -1, text);
    assert.ok(text.indexOf('File_index_js["index.js') !== -1, text);
    assert.ok(text.indexOf('File_lib_util_js["lib/util.js') !== -1, text);
    assert.ok(text.indexOf("File_index_js -->|imports| File_lib_util_js") !== -1, text);
    assert.ok(text.indexOf("File_lib_util_js -->|imports| File_lib_router_js") !== -1, text);
    // The htmlToCss edge from index.js to style.css is a file edge, so it survives.
    assert.ok(text.indexOf("File_index_js -->|loads stylesheet| File_style_css") !== -1, text);
  });

  it("does not draw member classes as separate nodes, and de-duplicates lifted edges", function () {
    var m = model();
    var text = view.createArchitectureDiagram(m.classes, m.relations, {});
    assert.ok(text.indexOf("Foo") === -1, text);
    assert.ok(text.indexOf("composition") === -1, text);
    assert.ok(text.indexOf("File_lib_util_js -->|imports| File_lib_util_js") === -1, text);
    var occurrences = text.split("File_lib_util_js -->|imports| File_lib_router_js").length - 1;
    assert.strictEqual(occurrences, 1, text);
  });

  it("is deterministic and returns empty text with no files", function () {
    var m = model();
    assert.strictEqual(
      view.createArchitectureDiagram(m.classes, m.relations, {}),
      view.createArchitectureDiagram(m.classes, m.relations, {})
    );
    assert.strictEqual(view.createArchitectureDiagram([], [], {}), "");
  });

  it("nests subfolders, uses soft group colours, and subtitles behaviour not object counts", function () {
    var classes = [
      fileClass(0, "lib/util.js", "js"),
      fileClass(1, "lib/recommendationEngine/scoring.js", "js", [
        { kind: "network", name: "GET /api/score" }
      ]),
      fileClass(2, "parsers/javascript/capabilities.js", "js")
    ];
    var relations = [
      { from: 0, to: 1, relationship: "jsImport" },
      { from: 1, to: 2, relationship: "jsImport" }
    ];
    var text = view.createArchitectureDiagram(classes, relations, {});
    // Nested: recommendationEngine sits inside the lib subgraph, not beside it.
    assert.ok(text.indexOf('subgraph group_lib["lib"]') !== -1, text);
    assert.ok(text.indexOf('subgraph group_lib_recommendationEngine["recommendationEngine"]') !== -1, text);
    assert.ok(text.indexOf('subgraph group_parsers_javascript["javascript"]') !== -1, text);
    // Soft group colours, one classDef per top-level folder, no saturated type classes.
    assert.ok(text.indexOf("classDef archGroup0 fill:#e8eefc") !== -1, text);
    assert.ok(text.indexOf("archJs") === -1, text);
    // Subtitle is the concrete behaviour, and the header states the file/edge counts.
    // A file with no behaviour falls back to its type, so no node has an empty body.
    assert.ok(text.indexOf("GET /api/score") !== -1, text);
    assert.ok(text.indexOf('File_lib_util_js["lib/util.js<br/>JavaScript"]') !== -1, text);
    assert.ok(text.indexOf("Defines objects") === -1, text);
    assert.ok(text.indexOf("%% WAVI architecture — 3 files, 2 file-to-file edges.") !== -1, text);
    assert.ok(text.indexOf('%%{init: {"flowchart"') !== -1, text);
  });

  it("lists the file's functions in the node body, including its composed classes'", function () {
    var classes = [
      fileClass(0, "lib/util.js", "js", [], { methods: ["+read(path)", "+write(path)"], properties: ["+cacheDir"] }),
      // A member inside lib/util.js: its functions are listed on the file's node, not drawn as a node.
      { key: 1, is_global: false, file: "lib/util.js", name: "Store", type: "object", capabilities: [], methods: ["+run()", "+stop()"], properties: ["+size"] },
      fileClass(2, "index.js", "js", [], { methods: [], properties: ["+version"] }),
      fileClass(3, "lib/empty.js", "js", [{ kind: "network", name: "GET /api/score" }]),
      fileClass(4, "style.css", "css")
    ];
    var relations = [
      { from: 2, to: 0, relationship: "jsImport" },
      { from: 0, to: 3, relationship: "jsImport" }
    ];
    var text = view.createArchitectureDiagram(classes, relations, {});
    // The file's own functions first, then its composed class's functions; no cap, no "+N more".
    assert.ok(text.indexOf('File_lib_util_js["lib/util.js<br/>read(path)<br/>write(path)<br/>run()<br/>stop()"]') !== -1, text);
    // A file with no functions shows its properties; the member class itself is never a node.
    assert.ok(text.indexOf('File_index_js["index.js<br/>version"]') !== -1, text);
    assert.ok(text.indexOf("Store") === -1, text);
    // With neither, the behaviour is the body, and then the file type.
    assert.ok(text.indexOf('File_lib_empty_js["lib/empty.js<br/>network GET /api/score"]') !== -1, text);
    assert.ok(text.indexOf('File_style_css["style.css<br/>CSS"]') !== -1, text);
  });

  it("labels every known relationship in plain English", function () {
    assert.strictEqual(view.edgeLabel("jsImport"), "imports");
    assert.strictEqual(view.edgeLabel("renders"), "renders");
    assert.strictEqual(view.edgeLabel("htmlToJs"), "loads script");
    assert.strictEqual(view.edgeLabel("htmlToCss"), "loads stylesheet");
    assert.strictEqual(view.edgeLabel("navigatesTo"), "links to");
    assert.strictEqual(view.edgeLabel("submitsTo"), "submits to");
    assert.strictEqual(view.edgeLabel("styles"), "styles");
  });

  it("resolves GitHub click links from the enclosing repo, and none without one", function () {
    var root = fs.mkdtempSync(path.join(os.tmpdir(), "wavi-gitbase-"));
    fs.mkdirSync(path.join(root, ".git"), { recursive: true });
    fs.writeFileSync(path.join(root, ".git", "config"), '[remote "origin"]\n\turl = https://github.com/example/repo.git\n');
    fs.writeFileSync(path.join(root, ".git", "HEAD"), "ref: refs/heads/main\n");
    var site = path.join(root, "site");
    fs.mkdirSync(site);
    var base = view.resolveGitBase(site);
    assert.ok(base, "no git base resolved");
    assert.strictEqual(base.baseUrl, "https://github.com/example/repo/blob/main");
    assert.strictEqual(base.analysedRel, "site");
    assert.strictEqual(view.resolveGitBase(fs.mkdtempSync(path.join(os.tmpdir(), "wavi-nogit-"))), null);
  });

  it("--architecture writes <name>-architecture.mmd next to the diagram", function () {
    var root = fs.mkdtempSync(path.join(os.tmpdir(), "wavi-arch-"));
    var site = path.join(root, "site");
    fs.mkdirSync(path.join(site, "lib"), { recursive: true });
    fs.writeFileSync(path.join(site, "index.js"), "require('./lib/util.js');");
    fs.writeFileSync(path.join(site, "lib", "util.js"), "function helper() {}");
    var out = path.join(root, "out", "architecture.mmd");
    var result = cp.spawnSync(process.execPath, [BIN, site, out, "--no-cache", "--no-svg", "--architecture"], { encoding: "utf8" });
    assert.strictEqual(result.status, 0, result.stderr);
    var archPath = path.join(root, "out", "architecture-architecture.mmd");
    assert.ok(fs.existsSync(archPath), "architecture file missing");
    var text = fs.readFileSync(archPath, "utf8");
    assert.ok(text.indexOf("flowchart LR") !== -1, text);
    assert.ok(text.indexOf('subgraph group_lib["lib"]') !== -1, text);
    assert.ok(text.indexOf("File_index_js -->|imports| File_lib_util_js") !== -1, text);
    // The file's functions are listed on its node, not hidden.
    assert.ok(text.indexOf('File_lib_util_js["lib/util.js<br/>helper()"]') !== -1, text);
  });

  it("--check --architecture passes when up to date and fails after a code change", function () {
    var root = fs.mkdtempSync(path.join(os.tmpdir(), "wavi-arch-check-"));
    var site = path.join(root, "site");
    fs.mkdirSync(path.join(site, "lib"), { recursive: true });
    fs.writeFileSync(path.join(site, "index.js"), "require('./lib/util.js');");
    fs.writeFileSync(path.join(site, "lib", "util.js"), "function helper() {}");
    fs.writeFileSync(path.join(site, "lib", "other.js"), "function other() {}");
    var out = path.join(root, "out", "architecture.mmd");
    var gen = cp.spawnSync(process.execPath, [BIN, site, out, "--no-cache", "--no-svg", "--architecture"], { encoding: "utf8" });
    assert.strictEqual(gen.status, 0, gen.stderr);
    var checkOk = cp.spawnSync(process.execPath, [BIN, site, out, "--no-cache", "--no-svg", "--architecture", "--check"], { encoding: "utf8" });
    assert.strictEqual(checkOk.status, 0, checkOk.stdout + checkOk.stderr);
    fs.writeFileSync(path.join(site, "index.js"), "require('./lib/util.js');\nrequire('./lib/other.js');\n");
    var checkStale = cp.spawnSync(process.execPath, [BIN, site, out, "--no-cache", "--no-svg", "--architecture", "--check"], { encoding: "utf8" });
    assert.strictEqual(checkStale.status, 1, checkStale.stdout + checkStale.stderr);
    assert.ok(checkStale.stderr.indexOf("architecture-architecture.mmd") !== -1, checkStale.stderr);
  });
});
