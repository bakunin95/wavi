"use strict";
// Server-rendered views (.ejs / .pug) in the system map: `res.render()` is a
// response step, templates are view nodes, and the map flags a render of a
// missing template, a local no route passes, and a template nothing uses.
// Tested against the demo app in test/fixtures/express-views.
var assert = require("assert");
var cp = require("child_process");
var fs = require("fs");
var os = require("os");
var path = require("path");

var views = require("../src/lib/systemMap/views");
var systemGraph = require("../src/lib/systemMap/systemGraph");

var BIN = path.resolve(__dirname, "..", "bin", "wavi");
var FIXTURE = path.join(__dirname, "fixtures", "express-views");

describe("views: template parsing", function () {
  it("reads EJS locals, includes with their locals, and control-flow tags", function () {
    var parsed = views.parseView(
      "<%# a comment naming ghostVar %>\n" +
      "<%- include('partials/head', { title: title }) %>\n" +
      "<h1><%= title %></h1>\n" +
      "<% if (user) { %><%= user.name %><% } %>\n" +
      "<p><%= todos.length %> — <%= summary %></p>\n",
      "ejs");
    assert.deepStrictEqual(parsed.variables, ["summary", "title", "todos", "user"]);
    assert.deepStrictEqual(parsed.includes, [{ view: "partials/head", locals: ["title"] }]);
    assert.strictEqual(parsed.extends, null);
  });

  it("reads Pug extends, includes, code output, attributes and conditions", function () {
    var parsed = views.parseView(
      "extends layout\n" +
      "include mixins/alert\n" +
      "block content\n" +
      "  h1= heading\n" +
      "  meta(property='og:url', content=siteURL)\n" +
      "  if user == admin\n" +
      "    p #{user.name}\n" +
      "  each todo in todos\n" +
      "    p= todo.text\n",
      "pug");
    assert.strictEqual(parsed.extends, "layout");
    assert.deepStrictEqual(parsed.includes, [{ view: "mixins/alert", locals: null }]);
    // `todo` is the loop variable of `each todo in todos` — template-defined,
    // not a local. `todos` is the collection the loop reads, so it stays.
    assert.deepStrictEqual(parsed.variables, ["admin", "heading", "siteURL", "todos", "user"]);
  });

  it("ignores client script inside a Pug script. block", function () {
    var parsed = views.parseView(
      "extends layout\n" +
      "block content\n" +
      "  h1= heading\n" +
      "  script.\n" +
      "    let a = foo;\n" +
      "\n" +
      "    const b = bar;\n" +
      "  script(type='text/plain', data-category='analytics').\n" +
      "    !function (f, b, e, v, t, s) {\n" +
      "      t = b.createElement(e);\n" +
      "      t.src = v;\n" +
      "    }(window, document, 'script', 'x.js');\n" +
      "  script\n" +
      "    const c = baz;\n" +
      "  //- a comment naming ghostVar so they only execute after the user\n" +
      "  p= footer\n",
      "pug");
    assert.deepStrictEqual(parsed.variables, ["footer", "heading"]);
  });

  it("does not read attribute names or quoted values as locals", function () {
    var parsed = views.parseView(
      "img(src=user.picture || user.gravatar(), width='96', height='96', referrerpolicy='no-referrer')\n" +
      ".small.text-muted= provider\n" +
      "a(href=link.replace('{w}x{h}', '640x360'), width='640')\n",
      "pug");
    assert.deepStrictEqual(parsed.variables, ["link", "provider", "user"]);
  });

  it("reads variables inside template-literal holes, and ignores regex literals and arrow params", function () {
    var parsed = views.parseView(
      "a(href=`${wikiLink}#${encodeURIComponent(section.replace(/\\s+/g, '_'))}`) #{ section }\n" +
      "p #{ items.map(place => place.name).join(', ') }\n",
      "pug");
    assert.deepStrictEqual(parsed.variables, ["items", "section", "wikiLink"]);
  });

  it("finds middleware locals, including _csrf from a lusca csrf middleware", function () {
    assert.deepStrictEqual(views.findMiddlewareLocals(FIXTURE), []);
    var tmp = fs.mkdtempSync(path.join(os.tmpdir(), "wavi-mw-locals-"));
    fs.writeFileSync(path.join(tmp, "app.js"),
      "var lusca = require('lusca');\n" +
      "app.use(lusca.csrf());\n" +
      "app.use(function (req, res, next) { res.locals.user = req.user; res.locals.messages = []; next(); });\n" +
      "app.locals.SITE = 'x';\n");
    assert.deepStrictEqual(views.findMiddlewareLocals(tmp), ["SITE", "_csrf", "messages", "user"]);
    fs.rmSync(tmp, { recursive: true, force: true });
  });

  it("resolves view names under views/ and relative to the including template", function () {
    assert.strictEqual(views.resolveViewName("index", FIXTURE), "views/index.ejs");
    assert.strictEqual(views.resolveViewName("partials/head", FIXTURE), "views/partials/head.ejs");
    assert.strictEqual(views.resolveViewName("legacy", FIXTURE), "views/legacy.pug");
    assert.strictEqual(views.resolveViewName("ghost", FIXTURE), null);
    assert.strictEqual(views.resolveViewName("head", FIXTURE, "views/partials"), "views/partials/head.ejs");
  });
});

describe("views: the fixture app maps end to end", function () {
  var map;
  before(function () {
    var tmp = fs.mkdtempSync(path.join(os.tmpdir(), "wavi-views-test-"));
    cp.execFileSync(process.execPath, [BIN, FIXTURE, path.join(tmp, "g.mmd"), "--no-svg", "--no-cache"], { stdio: "pipe" });
    var graph = JSON.parse(fs.readFileSync(path.join(tmp, "wavi-graph.json"), "utf8"));
    map = systemGraph.buildSystemMap({ rootFolder: FIXTURE, graph: graph });
    fs.rmSync(tmp, { recursive: true, force: true });
  });

  it("finds every template, with its engine", function () {
    assert.deepStrictEqual(map.views.map(function (v) { return v.file + ":" + v.engine; }), [
      "views/404.ejs:ejs",
      "views/about.ejs:ejs",
      "views/error.ejs:ejs",
      "views/index.ejs:ejs",
      "views/legacy.pug:pug",
      "views/partials/head.ejs:ejs",
      "views/partials/todo-list.ejs:ejs"
    ]);
  });

  it("records res.render as the flow's response step, with the template and locals", function () {
    var home = map.flows.filter(function (f) { return f.fullPath === "/"; })[0];
    assert.ok(home, JSON.stringify(map.flows.map(function (f) { return f.method + " " + f.fullPath; })));
    var render = home.steps.filter(function (s) { return s.kind === "response"; })[0];
    assert.ok(render, JSON.stringify(home.steps));
    assert.strictEqual(render.name, "res.render");
    assert.strictEqual(render.view, "index");
    assert.strictEqual(render.viewFile, "views/index.ejs");
    assert.deepStrictEqual(render.locals, ["title", "todos", "summary"]);
    assert.deepStrictEqual(home.views, ["index"]);
  });

  it("catches response.render and res.status(404).render too", function () {
    var about = map.flows.filter(function (f) { return f.fullPath === "/about"; })[0];
    var render = about.steps.filter(function (s) { return s.kind === "response"; })[0];
    assert.ok(render, JSON.stringify(about.steps));
    assert.strictEqual(render.viewFile, "views/about.ejs");
    var boom = map.flows.filter(function (f) { return f.fullPath === "/boom"; })[0];
    var boomRender = boom.steps.filter(function (s) { return s.kind === "response"; })[0];
    assert.ok(boomRender, JSON.stringify(boom.steps));
    assert.strictEqual(boomRender.view, "404");
    assert.strictEqual(boomRender.viewFile, "views/404.ejs");
  });

  it("treats spread locals as unknown, and finds the middleware-only render", function () {
    var spread = map.flows.filter(function (f) { return f.fullPath === "/spread"; })[0];
    var render = spread.steps.filter(function (s) { return s.kind === "response"; })[0];
    assert.ok(render, JSON.stringify(spread.steps));
    assert.strictEqual(render.view, "about");
    assert.strictEqual(render.locals, null); // { title, ...shared } may carry anything
    // error.ejs is rendered only by the catch-all app.use — no route, no
    // flow — but the loose-render scan still marks it used, with unknown
    // locals, so it raises neither a missing-locals nor a dead-code flag.
    var error = map.views.filter(function (v) { return v.file === "views/error.ejs"; })[0];
    assert.deepStrictEqual(error.renderedBy, []);
    assert.strictEqual(error.looseRenders.length, 1);
    assert.strictEqual(error.looseRenders[0].file, "app.js");
    assert.strictEqual(error.used, true);
    assert.deepStrictEqual(error.missingLocals, []);
  });

  it("joins templates to their routes, includes and missing locals", function () {
    var index = map.views.filter(function (v) { return v.file === "views/index.ejs"; })[0];
    assert.deepStrictEqual(index.renderedBy.map(function (r) { return r.route; }), ["GET /"]);
    assert.deepStrictEqual(index.renderedBy[0].locals, ["title", "todos", "summary"]);
    assert.deepStrictEqual(index.variables, ["missingVar", "summary", "title", "todos"]);
    assert.deepStrictEqual(index.includes.map(function (i) { return i.file; }),
      ["views/partials/head.ejs", "views/partials/todo-list.ejs"]);
    assert.deepStrictEqual(index.missingLocals, ["missingVar"]);
    assert.strictEqual(index.used, true);
    // Partials are used through include(), and their include-passed locals
    // count — head is not missing `title` even though no route renders it.
    var head = map.views.filter(function (v) { return v.file === "views/partials/head.ejs"; })[0];
    assert.deepStrictEqual(head.renderedBy, []);
    assert.deepStrictEqual(head.missingLocals, []);
    assert.strictEqual(head.used, true);
  });

  it("flags the ghost render, the missing local and the orphaned Pug template", function () {
    var ghost = map.flows.filter(function (f) { return f.fullPath === "/ghost"; })[0];
    var render = ghost.steps.filter(function (s) { return s.kind === "response"; })[0];
    assert.strictEqual(render.view, "ghost");
    assert.strictEqual(render.viewFile, null);
    var texts = map.risks.map(function (r) { return r.text; });
    assert.ok(texts.some(function (t) { return t.indexOf("GET /ghost renders view 'ghost' but no such template exists") !== -1; }),
      JSON.stringify(texts));
    assert.ok(texts.some(function (t) { return t.indexOf("View views/index.ejs uses 'missingVar' but no route passes it") !== -1; }),
      JSON.stringify(texts));
    assert.ok(texts.some(function (t) { return t.indexOf("View views/legacy.pug (pug) is never rendered") !== -1; }),
      JSON.stringify(texts));
  });

  it("adds view nodes and renders edges to the typed graph", function () {
    var node = map.nodes.filter(function (n) { return n.id === "view:views/index.ejs"; })[0];
    assert.ok(node, JSON.stringify(map.nodes.map(function (n) { return n.id; })));
    assert.strictEqual(node.kind, "view");
    assert.strictEqual(node.layer, "server");
    function hasEdge(from, to, rel) {
      return map.edges.some(function (e) { return e.from === from && e.to === to && e.relationship === rel; });
    }
    assert.ok(hasEdge("route:GET /", "view:views/index.ejs", "renders"));
    assert.ok(hasEdge("route:GET /about", "view:views/about.ejs", "renders"));
    assert.ok(hasEdge("view:views/index.ejs", "view:views/partials/head.ejs", "includes"));
    assert.ok(hasEdge("view:views/index.ejs", "view:views/partials/todo-list.ejs", "includes"));
  });
});

describe("views: wavi map golden run", function () {
  it("writes a Views section and the view nodes into system-graph.json", function () {
    var tmp = fs.mkdtempSync(path.join(os.tmpdir(), "wavi-views-golden-"));
    var out = path.join(tmp, "map");
    cp.execFileSync(process.execPath, [BIN, "map", FIXTURE, out, "--no-cache"], { stdio: "pipe" });
    var systemMd = fs.readFileSync(path.join(out, "SYSTEM.md"), "utf8");
    assert.ok(systemMd.indexOf("## Views") !== -1);
    assert.ok(systemMd.indexOf("views/index.ejs (ejs) — rendered by GET / (locals: title, todos, summary)") !== -1);
    assert.ok(systemMd.indexOf("MISSING LOCALS: missingVar") !== -1);
    assert.ok(systemMd.indexOf("views/legacy.pug (pug) — rendered by never rendered") !== -1);
    assert.ok(systemMd.indexOf("response: res.render('index') → views/index.ejs") !== -1);
    assert.ok(systemMd.indexOf("response: res.render('ghost') → view not found") !== -1);
    var sysMmd = fs.readFileSync(path.join(out, "system.mmd"), "utf8");
    assert.ok(sysMmd.indexOf("views/index.ejs") !== -1);
    var json = JSON.parse(fs.readFileSync(path.join(out, "system-graph.json"), "utf8"));
    assert.strictEqual(json.views.length, 7);
    assert.ok(json.nodes.some(function (n) { return n.id === "view:views/index.ejs"; }));
    fs.rmSync(tmp, { recursive: true, force: true });
  });
});
