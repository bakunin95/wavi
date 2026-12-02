"use strict";
// --architecture: one node per file, grouped by folder, plain-English edges, each node
// shaped by what it is (database cylinder, cache stadium, parser parallelogram) and
// coloured by file type — file path, what it is or does, then labelled functions and
// properties, capped at 8 per section.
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

// A fake git repo: config with an origin remote, a recorded default branch,
// and no HEAD file unless a test writes one (CI checks out a detached HEAD).
// Returns the repo root; the analysed folder is <root>/site.
function gitRepoFixture(defaultBranch, config) {
  var root = fs.mkdtempSync(path.join(os.tmpdir(), "wavi-gitbase-"));
  fs.mkdirSync(path.join(root, ".git", "refs", "remotes", "origin"), { recursive: true });
  fs.writeFileSync(path.join(root, ".git", "config"), config || '[remote "origin"]\n\turl = https://github.com/example/repo.git\n');
  if (defaultBranch) {
    fs.writeFileSync(path.join(root, ".git", "refs", "remotes", "origin", "HEAD"), "ref: refs/remotes/origin/" + defaultBranch + "\n");
  }
  fs.mkdirSync(path.join(root, "site"));
  return root;
}

describe("architecture view", function () {
  this.timeout(60000);

  it("draws one node per file, grouped by folder, with plain-English edges", function () {
    var m = model();
    var text = view.createArchitectureDiagram(m.classes, m.relations, {});
    assert.ok(text.indexOf("flowchart LR") !== -1, text);
    assert.ok(text.indexOf('subgraph group_lib["lib"]') !== -1, text);
    assert.ok(text.indexOf('File_index_js["<div style=\'text-align:left\'>index.js') !== -1, text);
    assert.ok(text.indexOf('File_lib_util_js["<div style=\'text-align:left\'>lib/util.js') !== -1, text);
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
    // Colours come from the file type now, not the folder: one classDef per type present.
    assert.ok(text.indexOf("classDef archJs fill:#eff6ff,stroke:#2563eb,stroke-width:2px,color:#1e3a8a") !== -1, text);
    assert.ok(text.indexOf("archGroup0") === -1, text);
    // Subtitle is the concrete behaviour, and the header states the file/edge counts.
    // A file with no behaviour falls back to its type, so no node has an empty body.
    assert.ok(text.indexOf("GET /api/score") !== -1, text);
    assert.ok(text.indexOf('File_lib_util_js["<div style=\'text-align:left\'>lib/util.js<br/>JavaScript</div>"]') !== -1, text);
    assert.ok(text.indexOf("Defines objects") === -1, text);
    assert.ok(text.indexOf("%% WAVI architecture — 3 files, 2 file-to-file edges.") !== -1, text);
    assert.ok(text.indexOf('%%{init: {"flowchart"') !== -1, text);
    // Natural size, not scaled-to-fit: a big graph scaled down to its
    // container is unreadable.
    assert.ok(text.indexOf('"useMaxWidth": false') !== -1, text);
  });

  it("left-aligns node text and draws a rule between the sections", function () {
    var classes = [
      fileClass(0, "lib/shop.js", "js",
        [{ kind: "route", name: "GET /", detail: "handler=list" }],
        { methods: ["+list(req, res)", "+create(req, res)"], properties: ["+router", '+font = "Helvetica Neue"'] })
    ];
    var text = view.createArchitectureDiagram(classes, [], {});
    // One left-aligned div per node, a real rule between title, functions and properties.
    assert.ok(text.indexOf("<div style='text-align:left'>lib/shop.js<br/>") !== -1, text);
    var label = text.slice(text.indexOf("File_lib_shop_js"));
    assert.ok(label.indexOf("<hr style='border-top:2px solid #94a3b8'/>functions:<br/>list(req, res)") !== -1, label);
    assert.ok(label.indexOf("<hr style='border-top:2px solid #94a3b8'/>properties:<br/>router") !== -1, label);
    assert.ok(label.indexOf("functions:") < label.indexOf("properties:"), label);
    // Quotes become the Mermaid entity — the backslash form broke parsing of
    // overview labels (express/examples failed on CSS font values).
    assert.ok(label.indexOf('font = #quot;Helvetica Neue#quot;') !== -1, label);
    assert.ok(label.indexOf('\\"Helvetica') === -1, label);
  });

  it("shapes nodes by role and colours them by file type", function () {
    var classes = [
      fileClass(0, "lib/database.js", "js"),
      fileClass(1, "lib/cache.js", "js"),
      fileClass(2, "parsers/javascript.js", "js"),
      fileClass(3, "lib/parseJs.js", "js"),
      fileClass(4, "lib/config.js", "js"),
      fileClass(5, "lib/router.js", "js"),
      fileClass(6, "lib/util.js", "js"),
      fileClass(7, "site/index.html", "html"),
      fileClass(8, "site/main.css", "css"),
      fileClass(9, "data.json", "json")
    ];
    var text = view.createArchitectureDiagram(classes, [], {});
    // A database is a cylinder, a cache a stadium, parsers parallelograms.
    assert.ok(text.indexOf('File_lib_database_js[("<div style=\'text-align:left\'>lib/database.js<br/>database</div>")]') !== -1, text);
    assert.ok(text.indexOf('File_lib_cache_js(["<div style=\'text-align:left\'>lib/cache.js<br/>cache</div>"])') !== -1, text);
    assert.ok(text.indexOf('File_parsers_javascript_js[/"<div style=\'text-align:left\'>parsers/javascript.js<br/>parser</div>"/]') !== -1, text);
    assert.ok(text.indexOf('File_lib_parseJs_js[/"<div style=\'text-align:left\'>lib/parseJs.js<br/>parser</div>"/]') !== -1, text);
    // A router is a server by role and a config file is a config, but both keep the plain box shape.
    assert.ok(text.indexOf('File_lib_router_js["<div style=\'text-align:left\'>lib/router.js<br/>server</div>"]') !== -1, text);
    assert.ok(text.indexOf('File_lib_config_js["<div style=\'text-align:left\'>lib/config.js<br/>config</div>"]') !== -1, text);
    // Plain code stays a box with its type line.
    assert.ok(text.indexOf('File_lib_util_js["<div style=\'text-align:left\'>lib/util.js<br/>JavaScript</div>"]') !== -1, text);
    // Colours by type, not by folder.
    assert.ok(text.indexOf("classDef archJs fill:#eff6ff") !== -1, text);
    assert.ok(text.indexOf("classDef archHtml fill:#f0fdf4") !== -1, text);
    assert.ok(text.indexOf("classDef archCss fill:#f5f3ff") !== -1, text);
    assert.ok(text.indexOf("classDef archJson fill:#fffbeb") !== -1, text);
    assert.ok(text.indexOf("class File_lib_database_js archJs") !== -1, text);
    assert.ok(text.indexOf("archGroup") === -1, text);
    // The header documents the shapes and colours.
    assert.ok(text.indexOf("%% Shapes: [(...)] database") !== -1, text);
  });

  it("nodeRole reads the filename, folder and capabilities — and nothing else", function () {
    function role(file, caps) { return view.nodeRole({ file: file, cls: { capabilities: caps || [] } }); }
    assert.strictEqual(role("lib/database.js"), "database");
    assert.strictEqual(role("lib/userDb.js"), "database");
    assert.strictEqual(role("lib/cache.js"), "cache");
    assert.strictEqual(role("parsers/css.js"), "parser");
    assert.strictEqual(role("lib/parseJs.js"), "parser");
    assert.strictEqual(role("dashboard/server.js"), "server");
    assert.strictEqual(role("lib/config.js"), "config");
    assert.strictEqual(role("bin/wavi"), "entry");
    assert.strictEqual(role("test/util.test.js"), "test");
    // Substrings are not words: "latest" is not a test file, "adblock" is not a database.
    assert.strictEqual(role("lib/latest.js"), "code");
    assert.strictEqual(role("lib/adblock.js"), "code");
    // Capabilities are the fallback when the filename says nothing.
    assert.strictEqual(role("lib/plain.js", [{ kind: "storage" }]), "database");
    assert.strictEqual(role("lib/plain.js", [{ kind: "route" }]), "server");
    assert.strictEqual(role("lib/plain.js"), "code");
  });

  it("lists the file's functions and properties under labels, after what the file is", function () {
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
    // Title, then what the file is, then labelled sections: the file's own
    // functions first, then its composed class's functions, then properties.
    assert.ok(text.indexOf('File_lib_util_js["<div style=\'text-align:left\'>lib/util.js<br/>JavaScript<hr style=\'border-top:2px solid #94a3b8\'/>functions:<br/>read(path)<br/>write(path)<br/>run()<br/>stop()<hr style=\'border-top:2px solid #94a3b8\'/>properties:<br/>cacheDir<br/>size</div>"]') !== -1, text);
    // A file with no functions still shows its type line, then its properties; the member class itself is never a node.
    assert.ok(text.indexOf('File_index_js["<div style=\'text-align:left\'>index.js<br/>JavaScript<hr style=\'border-top:2px solid #94a3b8\'/>properties:<br/>version</div>"]') !== -1, text);
    assert.ok(text.indexOf("Store") === -1, text);
    // With neither, the behaviour is the second line, and then the file type.
    assert.ok(text.indexOf('File_lib_empty_js["<div style=\'text-align:left\'>lib/empty.js<br/>network GET /api/score</div>"]') !== -1, text);
    assert.ok(text.indexOf('File_style_css["<div style=\'text-align:left\'>style.css<br/>CSS</div>"]') !== -1, text);
  });

  it("caps each section at 8 items and counts the rest, so a box never explodes", function () {
    var methods = [];
    var properties = [];
    for (var i = 1; i <= 12; i++) methods.push("+fn" + i + "()");
    for (var j = 1; j <= 10; j++) properties.push("+const" + j + " = " + j);
    var classes = [
      fileClass(0, "lib/big.js", "js", [], { methods: methods, properties: properties })
    ];
    var text = view.createArchitectureDiagram(classes, [], {});
    // First 8 of each section, then the count; the 9th item never appears.
    assert.ok(text.indexOf('File_lib_big_js["<div style=\'text-align:left\'>lib/big.js<br/>JavaScript<hr style=\'border-top:2px solid #94a3b8\'/>functions:<br/>fn1()<br/>fn2()<br/>fn3()<br/>fn4()<br/>fn5()<br/>fn6()<br/>fn7()<br/>fn8()<br/>+4 more functions<hr style=\'border-top:2px solid #94a3b8\'/>properties:<br/>const1 = 1<br/>const2 = 2<br/>const3 = 3<br/>const4 = 4<br/>const5 = 5<br/>const6 = 6<br/>const7 = 7<br/>const8 = 8<br/>+2 more properties</div>"]') !== -1, text);
    assert.ok(text.indexOf("fn9()") === -1, text);
    assert.ok(text.indexOf("const9") === -1, text);
  });

  it("detail levels: low shows file + identity only, high shows everything uncapped", function () {
    var methods = [];
    for (var i = 1; i <= 12; i++) methods.push("+fn" + i + "()");
    var classes = [
      fileClass(0, "lib/big.js", "js", [], { methods: methods, properties: ["+a", "+b"] }),
      fileClass(1, "lib/plain.js", "js")
    ];
    var low = view.createArchitectureDiagram(classes, [], { architectureDetail: "low" });
    assert.ok(low.indexOf('File_lib_big_js["<div style=\'text-align:left\'>lib/big.js<br/>JavaScript</div>"]') !== -1, low);
    assert.ok(low.indexOf("functions:") === -1, low);
    assert.ok(low.indexOf("fn1()") === -1, low);
    assert.ok(low.indexOf("Detail: low") !== -1, low);
    var high = view.createArchitectureDiagram(classes, [], { architectureDetail: "high" });
    assert.ok(high.indexOf("fn12()") !== -1, high);
    assert.ok(high.indexOf("more functions") === -1, high);
    assert.ok(high.indexOf("Detail: high") !== -1, high);
    assert.throws(function () {
      view.createArchitectureDiagram(classes, [], { architectureDetail: "huge" });
    }, /Unknown architecture detail level/);
  });

  it("renders the same view as Markdown: folders, files, identity, labelled lists, edges", function () {
    var classes = [
      fileClass(0, "lib/util.js", "js", [], { methods: ["+read(path)", "+write(path)"], properties: ["+cacheDir"] }),
      // A member inside lib/util.js: its functions are listed on the file's section, not as a section.
      { key: 1, is_global: false, file: "lib/util.js", name: "Store", type: "object", capabilities: [], methods: ["+run()"], properties: [] },
      fileClass(2, "index.js", "js", [], { methods: [], properties: ["+version"] }),
      fileClass(3, "style.css", "css")
    ];
    var relations = [
      { from: 2, to: 0, relationship: "jsImport" },
      { from: 0, to: 3, relationship: "htmlToCss" }
    ];
    var md = view.createArchitectureMarkdown(classes, relations, {});
    assert.ok(md.indexOf("# Architecture\n") === 0, md);
    assert.ok(md.indexOf("3 files, 2 file-to-file edges. Detail: medium") !== -1, md);
    assert.ok(md.indexOf("## lib\n") !== -1, md);
    assert.ok(md.indexOf("### lib/util.js\n") !== -1, md);
    assert.ok(md.indexOf("JavaScript\n") !== -1, md);
    assert.ok(md.indexOf("**functions:**\n\n- read(path)\n- write(path)\n- run()\n") !== -1, md);
    assert.ok(md.indexOf("**properties:**\n\n- cacheDir\n") !== -1, md);
    assert.ok(md.indexOf("## Edges\n\n- index.js imports lib/util.js\n- lib/util.js loads stylesheet style.css\n") !== -1, md);
    assert.ok(md.indexOf("Store") === -1, md);
    assert.strictEqual(view.createArchitectureMarkdown(classes, relations, {}), md);
    assert.strictEqual(view.createArchitectureMarkdown([], [], {}), "");
  });

  it("Markdown honours the detail level too", function () {
    var methods = [];
    for (var i = 1; i <= 10; i++) methods.push("+fn" + i + "()");
    var classes = [fileClass(0, "lib/big.js", "js", [], { methods: methods, properties: [] })];
    var low = view.createArchitectureMarkdown(classes, [], { architectureDetail: "low" });
    assert.ok(low.indexOf("**functions:**") === -1, low);
    assert.ok(low.indexOf("fn1()") === -1, low);
    var high = view.createArchitectureMarkdown(classes, [], { architectureDetail: "high" });
    assert.ok(high.indexOf("- fn10()\n") !== -1, high);
    assert.ok(high.indexOf("more functions") === -1, high);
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
    var root = gitRepoFixture("main");
    var site = path.join(root, "site");
    var base = view.resolveGitBase(site);
    assert.ok(base, "no git base resolved");
    assert.strictEqual(base.baseUrl, "https://github.com/example/repo/blob/main");
    assert.strictEqual(base.analysedRel, "site");
    assert.strictEqual(view.resolveGitBase(fs.mkdtempSync(path.join(os.tmpdir(), "wavi-nogit-"))), null);
  });

  it("--git-ref wins over the default branch, and refs/heads/ is stripped", function () {
    var root = gitRepoFixture("main");
    var site = path.join(root, "site");
    assert.strictEqual(view.resolveGitBase(site, "feature/x").baseUrl, "https://github.com/example/repo/blob/feature/x");
    assert.strictEqual(view.resolveGitBase(site, "refs/heads/release").baseUrl, "https://github.com/example/repo/blob/release");
    assert.strictEqual(view.resolveGitBase(site, "refs/remotes/origin/other").baseUrl, "https://github.com/example/repo/blob/other");
  });

  it("reads the url from [remote \"origin\"], not the first url in the config", function () {
    var config = '[remote "upstream"]\n\turl = git@gitlab.com:other/repo.git\n[remote "origin"]\n\turl = https://github.com/example/repo.git\n';
    var root = gitRepoFixture("main", config);
    assert.strictEqual(view.resolveGitBase(path.join(root, "site")).baseUrl, "https://github.com/example/repo/blob/main");
    var noOrigin = gitRepoFixture("main", '[remote "upstream"]\n\turl = https://github.com/example/repo.git\n');
    assert.strictEqual(view.resolveGitBase(path.join(noOrigin, "site")), null);
  });

  it("resolves links on a detached HEAD, and none when no ref can be found", function () {
    var root = gitRepoFixture("main");
    // CI checks out a detached HEAD: a raw SHA, no ref line. Links must survive it.
    fs.writeFileSync(path.join(root, ".git", "HEAD"), "9a79895d9430b1c2d3e4f5a6b7c8d9e0f1a2b3c4\n");
    assert.strictEqual(view.resolveGitBase(path.join(root, "site")).baseUrl, "https://github.com/example/repo/blob/main");
    var noRef = gitRepoFixture(null);
    assert.strictEqual(view.resolveGitBase(path.join(noRef, "site")), null);
    assert.strictEqual(view.resolveGitBase(path.join(noRef, "site"), "main").baseUrl, "https://github.com/example/repo/blob/main");
  });

  it("--git-ref sets the branch in the generated diagram and Markdown links", function () {
    var root = gitRepoFixture("main");
    var site = path.join(root, "site");
    fs.writeFileSync(path.join(site, "index.js"), "require('./lib/util.js');");
    fs.mkdirSync(path.join(site, "lib"));
    fs.writeFileSync(path.join(site, "lib", "util.js"), "function helper() {}");
    var out = path.join(root, "out", "architecture.mmd");
    var result = cp.spawnSync(process.execPath, [BIN, site, out, "--no-cache", "--no-svg", "--overview", "--overview-md", "--git-ref", "feature/x"], { encoding: "utf8" });
    assert.strictEqual(result.status, 0, result.stderr);
    var text = fs.readFileSync(path.join(root, "out", "architecture-overview.mmd"), "utf8");
    assert.ok(text.indexOf("https://github.com/example/repo/blob/feature/x/site/index.js") !== -1, text);
    var md = fs.readFileSync(path.join(root, "out", "architecture-overview.md"), "utf8");
    assert.ok(md.indexOf("https://github.com/example/repo/blob/feature/x/site/index.js") !== -1, md);
    // The deprecated -architecture.* aliases carry the same content.
    assert.strictEqual(fs.readFileSync(path.join(root, "out", "architecture-architecture.mmd"), "utf8"), text);
    assert.strictEqual(fs.readFileSync(path.join(root, "out", "architecture-architecture.md"), "utf8"), md);
  });

  it("--overview writes <name>-overview.mmd next to the diagram, plus the -architecture alias", function () {
    var root = fs.mkdtempSync(path.join(os.tmpdir(), "wavi-arch-"));
    var site = path.join(root, "site");
    fs.mkdirSync(path.join(site, "lib"), { recursive: true });
    fs.writeFileSync(path.join(site, "index.js"), "require('./lib/util.js');");
    fs.writeFileSync(path.join(site, "lib", "util.js"), "function helper() {}");
    var out = path.join(root, "out", "architecture.mmd");
    var result = cp.spawnSync(process.execPath, [BIN, site, out, "--no-cache", "--no-svg", "--overview"], { encoding: "utf8" });
    assert.strictEqual(result.status, 0, result.stderr);
    var archPath = path.join(root, "out", "architecture-overview.mmd");
    assert.ok(fs.existsSync(archPath), "overview file missing");
    var text = fs.readFileSync(archPath, "utf8");
    assert.ok(text.indexOf("flowchart LR") !== -1, text);
    assert.ok(text.indexOf('subgraph group_lib["lib"]') !== -1, text);
    assert.ok(text.indexOf("File_index_js -->|imports| File_lib_util_js") !== -1, text);
    // The file's functions are listed on its node, under the label, not hidden.
    assert.ok(text.indexOf('File_lib_util_js["<div style=\'text-align:left\'>lib/util.js<br/>JavaScript<hr style=\'border-top:2px solid #94a3b8\'/>functions:<br/>helper()</div>"]') !== -1, text);
    var aliasPath = path.join(root, "out", "architecture-architecture.mmd");
    assert.ok(fs.existsSync(aliasPath), "deprecated alias file missing");
    assert.strictEqual(fs.readFileSync(aliasPath, "utf8"), text);
  });

  it("--architecture is a deprecated alias for --overview", function () {
    var root = fs.mkdtempSync(path.join(os.tmpdir(), "wavi-arch-alias-"));
    var site = path.join(root, "site");
    fs.mkdirSync(path.join(site, "lib"), { recursive: true });
    fs.writeFileSync(path.join(site, "index.js"), "require('./lib/util.js');");
    fs.writeFileSync(path.join(site, "lib", "util.js"), "function helper() {}");
    var out = path.join(root, "out", "architecture.mmd");
    var result = cp.spawnSync(process.execPath, [BIN, site, out, "--no-cache", "--no-svg", "--architecture"], { encoding: "utf8" });
    assert.strictEqual(result.status, 0, result.stderr);
    assert.ok(fs.existsSync(path.join(root, "out", "architecture-overview.mmd")), "overview file missing via alias flag");
  });

  it("--check --overview passes when up to date and fails after a code change", function () {
    var root = fs.mkdtempSync(path.join(os.tmpdir(), "wavi-arch-check-"));
    var site = path.join(root, "site");
    fs.mkdirSync(path.join(site, "lib"), { recursive: true });
    fs.writeFileSync(path.join(site, "index.js"), "require('./lib/util.js');");
    fs.writeFileSync(path.join(site, "lib", "util.js"), "function helper() {}");
    fs.writeFileSync(path.join(site, "lib", "other.js"), "function other() {}");
    var out = path.join(root, "out", "architecture.mmd");
    var gen = cp.spawnSync(process.execPath, [BIN, site, out, "--no-cache", "--no-svg", "--overview"], { encoding: "utf8" });
    assert.strictEqual(gen.status, 0, gen.stderr);
    var checkOk = cp.spawnSync(process.execPath, [BIN, site, out, "--no-cache", "--no-svg", "--overview", "--check"], { encoding: "utf8" });
    assert.strictEqual(checkOk.status, 0, checkOk.stdout + checkOk.stderr);
    fs.writeFileSync(path.join(site, "index.js"), "require('./lib/util.js');\nrequire('./lib/other.js');\n");
    var checkStale = cp.spawnSync(process.execPath, [BIN, site, out, "--no-cache", "--no-svg", "--overview", "--check"], { encoding: "utf8" });
    assert.strictEqual(checkStale.status, 1, checkStale.stdout + checkStale.stderr);
    assert.ok(checkStale.stderr.indexOf("architecture-overview.mmd") !== -1, checkStale.stderr);
  });

  it("--overview-md writes <name>-overview.md, and --overview-detail high uncaps the diagram", function () {
    var root = fs.mkdtempSync(path.join(os.tmpdir(), "wavi-arch-md-"));
    var site = path.join(root, "site");
    fs.mkdirSync(path.join(site, "lib"), { recursive: true });
    fs.writeFileSync(path.join(site, "index.js"), "require('./lib/util.js');");
    var util = "";
    for (var i = 1; i <= 10; i++) util += "function f" + i + "() {}\n";
    fs.writeFileSync(path.join(site, "lib", "util.js"), util);
    var out = path.join(root, "out", "architecture.mmd");
    var result = cp.spawnSync(process.execPath, [BIN, site, out, "--no-cache", "--no-svg", "--overview", "--overview-md", "--overview-detail", "high"], { encoding: "utf8" });
    assert.strictEqual(result.status, 0, result.stderr);
    var mdPath = path.join(root, "out", "architecture-overview.md");
    assert.ok(fs.existsSync(mdPath), "overview md missing");
    var md = fs.readFileSync(mdPath, "utf8");
    assert.ok(md.indexOf("# Architecture\n") === 0, md);
    assert.ok(md.indexOf("- f10()\n") !== -1, md);
    assert.ok(md.indexOf("more functions") === -1, md);
    var arch = fs.readFileSync(path.join(root, "out", "architecture-overview.mmd"), "utf8");
    assert.ok(arch.indexOf("f10()") !== -1, arch);
    assert.ok(arch.indexOf("Detail: high") !== -1, arch);
  });

  it("--overview-md alone writes only the Markdown, and a bad detail level fails", function () {
    var root = fs.mkdtempSync(path.join(os.tmpdir(), "wavi-arch-md-only-"));
    var site = path.join(root, "site");
    fs.mkdirSync(site);
    fs.writeFileSync(path.join(site, "index.js"), "function helper() {}");
    var out = path.join(root, "out", "architecture.mmd");
    var result = cp.spawnSync(process.execPath, [BIN, site, out, "--no-cache", "--no-svg", "--overview-md"], { encoding: "utf8" });
    assert.strictEqual(result.status, 0, result.stderr);
    assert.ok(fs.existsSync(path.join(root, "out", "architecture-overview.md")), "md missing");
    assert.ok(!fs.existsSync(path.join(root, "out", "architecture-overview.mmd")), "flowchart should not exist without --overview");
    var bad = cp.spawnSync(process.execPath, [BIN, site, out, "--no-cache", "--no-svg", "--overview-detail", "huge"], { encoding: "utf8" });
    assert.notStrictEqual(bad.status, 0, bad.stdout + bad.stderr);
    assert.ok((bad.stderr + bad.stdout).indexOf("Unknown --overview-detail") !== -1, bad.stderr + bad.stdout);
    var badAlias = cp.spawnSync(process.execPath, [BIN, site, out, "--no-cache", "--no-svg", "--architecture-detail", "huge"], { encoding: "utf8" });
    assert.notStrictEqual(badAlias.status, 0, badAlias.stdout + badAlias.stderr);
    assert.ok((badAlias.stderr + badAlias.stdout).indexOf("Unknown --architecture-detail") !== -1, badAlias.stderr + badAlias.stdout);
  });
});
