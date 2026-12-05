"use strict";
// Framework route map (queue item 2, framework half): Next.js App Router
// file-based routes + the server/client boundary, tested against the demo
// Next app in test/fixtures/next-app.
var assert = require("assert");
var cp = require("child_process");
var fs = require("fs");
var os = require("os");
var path = require("path");

var parseJs = require("../src/lib/parseJs");
var caps = require("../src/parsers/javascript/capabilities");
var frameworkRoutes = require("../src/lib/systemMap/frameworkRoutes");
var systemGraph = require("../src/lib/systemMap/systemGraph");
var mapWriter = require("../src/lib/systemMap/mapWriter");

var BIN = path.resolve(__dirname, "..", "bin", "wavi");
var FIXTURE = path.join(__dirname, "fixtures", "next-app");

function collect(code, file) {
  var ast = parseJs.parseProgram(code, file || "test.js", { locations: true });
  return caps.collect(ast, { filePath: file || "test.js" }).capabilities;
}

function capOf(list, kind, name) {
  return list.filter(function (c) { return c.kind === kind && (!name || c.name === name); })[0];
}

describe("framework routes: App Router paths", function () {
  it("maps pages and route handlers from the file path", function () {
    assert.deepStrictEqual(frameworkRoutes.appRouteFromFile("app/page.tsx"),
      { kind: "page", routePath: "/", framework: "next" });
    assert.deepStrictEqual(frameworkRoutes.appRouteFromFile("src/app/blog/page.tsx"),
      { kind: "page", routePath: "/blog", framework: "next" });
    assert.deepStrictEqual(frameworkRoutes.appRouteFromFile("app/api/orders/route.ts"),
      { kind: "route", routePath: "/api/orders", framework: "next" });
    assert.deepStrictEqual(frameworkRoutes.appRouteFromFile("app/blog/[slug]/page.tsx"),
      { kind: "page", routePath: "/blog/{slug}", framework: "next" });
    assert.deepStrictEqual(frameworkRoutes.appRouteFromFile("app/docs/[...slug]/page.tsx"),
      { kind: "page", routePath: "/docs/{...slug}", framework: "next" });
    assert.deepStrictEqual(frameworkRoutes.appRouteFromFile("app/shop/[[...slug]]/page.tsx"),
      { kind: "page", routePath: "/shop/{...slug}", framework: "next" });
  });

  it("drops route groups, and ignores non-route files", function () {
    assert.deepStrictEqual(frameworkRoutes.appRouteFromFile("app/(marketing)/about/page.tsx"),
      { kind: "page", routePath: "/about", framework: "next" });
    assert.strictEqual(frameworkRoutes.appRouteFromFile("app/layout.tsx"), null);
    assert.strictEqual(frameworkRoutes.appRouteFromFile("app/utils/format.ts"), null);
    assert.strictEqual(frameworkRoutes.appRouteFromFile("components/Nav.tsx"), null);
    assert.strictEqual(frameworkRoutes.appRouteFromFile("pages/index.js"), null);
    assert.strictEqual(frameworkRoutes.appRouteFromFile("app/page.css"), null);
  });
});

describe("framework routes: boundary + handlers from the AST", function () {
  it("reads the directive prologue, and only the prologue", function () {
    function boundary(code) {
      return frameworkRoutes.boundaryOf(parseJs.parseProgram(code, "test.js", { locations: true }));
    }
    assert.strictEqual(boundary('"use client";\nexport default function Nav() { return null; }\n'), "client");
    assert.strictEqual(boundary('"use server";\nasync function save() {}\n'), "server");
    assert.strictEqual(boundary('export default function Home() { return null; }\n'), null);
    // A directive after real code is a plain string, not a directive.
    assert.strictEqual(boundary('var x = 1;\n"use client";\n'), null);
  });

  it("finds exported GET/POST handlers, both declaration forms", function () {
    var ast = parseJs.parseProgram(
      "export async function GET() { return Response.json([]); }\n" +
      "export const POST = async (req) => { return Response.json({}); };\n" +
      "export function helper() {}\n" +
      "export { GET as Aliased };\n",
      "route.ts", { locations: true });
    assert.deepStrictEqual(
      frameworkRoutes.exportedRouteHandlers(ast).map(function (h) { return h.name; }),
      ["GET", "POST"]);
  });
});

describe("framework routes: capabilities", function () {
  it("route.ts exports become route capabilities with the handler", function () {
    var list = collect(
      "export async function GET() { return Response.json([]); }\n" +
      "export const POST = async (req) => { return Response.json({}); };\n",
      "app/api/orders/route.ts");
    assert.strictEqual(capOf(list, "route", "GET /api/orders").detail, "handler=GET");
    assert.strictEqual(capOf(list, "route", "POST /api/orders").detail, "handler=POST");
    assert.strictEqual(list.filter(function (c) { return c.kind === "route"; }).length, 2);
  });

  it("page.tsx becomes a framework-route, server by default, client with the directive", function () {
    var server = collect("export default function Home() { return <main/>; }\n", "app/page.tsx");
    assert.strictEqual(capOf(server, "framework-route", "GET /").detail, "framework=next; boundary=server");
    var client = collect('"use client";\nexport default function Post() { return <article/>; }\n', "app/blog/[slug]/page.tsx");
    assert.strictEqual(capOf(client, "framework-route", "GET /blog/{slug}").detail, "framework=next; boundary=client");
    assert.strictEqual(capOf(client, "boundary", "client").detail, "framework=next");
    // Route groups never leak into the URL.
    var grouped = collect("export default function About() { return <main/>; }\n", "app/(marketing)/about/page.tsx");
    assert.ok(capOf(grouped, "framework-route", "GET /about"));
  });

  it("a plain component file gets a boundary capability and nothing else framework", function () {
    var list = collect('"use client";\nexport default function Nav() { return <nav/>; }\n', "components/Nav.tsx");
    assert.strictEqual(capOf(list, "boundary", "client").detail, "framework=next");
    assert.strictEqual(list.filter(function (c) { return c.kind === "framework-route" || c.kind === "route"; }).length, 0);
    var plain = collect("export function formatId(id) { return id; }\n", "lib/format.ts");
    assert.strictEqual(plain.filter(function (c) { return c.kind === "boundary"; }).length, 0);
  });
});

describe("framework routes: system map on the fixture", function () {
  var graph;
  var map;
  var tmp;
  var outDir;
  before(function () {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), "wavi-next-test-"));
    outDir = path.join(tmp, "map");
    cp.execFileSync(process.execPath, [BIN, FIXTURE, path.join(tmp, "g.mmd"), "--no-svg", "--no-cache"], { stdio: "pipe" });
    graph = JSON.parse(fs.readFileSync(path.join(tmp, "wavi-graph.json"), "utf8"));
    map = systemGraph.buildSystemMap({ rootFolder: FIXTURE, graph: graph });
    mapWriter.writeMap(outDir, map);
  });
  after(function () { fs.rmSync(tmp, { recursive: true, force: true }); });

  it("builds flows for the route handlers, with the handler resolved", function () {
    assert.deepStrictEqual(map.flows.map(function (f) { return f.method + " " + f.fullPath; }),
      ["GET /api/orders", "POST /api/orders", "GET /api/posts/{id}"]);
    map.flows.forEach(function (flow) {
      assert.ok(flow.handler.found, flow.method + " " + flow.fullPath);
      assert.strictEqual(flow.confidence, "static");
    });
    var get = map.flows.filter(function (f) { return f.method === "GET" && f.fullPath === "/api/orders"; })[0];
    assert.strictEqual(get.handler.name, "GET");
    assert.strictEqual(get.file, "app/api/orders/route.ts");
  });

  it("lists the pages with their route and boundary", function () {
    var fw = map.pages.filter(function (p) { return p.route; })
      .map(function (p) { return p.route + "|" + p.boundary + "|" + p.file; }).sort();
    assert.deepStrictEqual(fw, [
      "/about|server|app/(marketing)/about/page.tsx",
      "/blog/{slug}|client|app/blog/[slug]/page.tsx",
      "/|server|app/page.tsx"
    ]);
  });

  it("draws page nodes on the right side of the boundary, and the fetch edge", function () {
    var home = map.nodes.filter(function (n) { return n.id === "page:app/page.tsx"; })[0];
    assert.ok(home, JSON.stringify(map.nodes.map(function (n) { return n.id; })));
    assert.strictEqual(home.layer, "server");
    assert.strictEqual(home.route, "/");
    assert.strictEqual(home.boundary, "server");
    var blog = map.nodes.filter(function (n) { return n.id === "page:app/blog/[slug]/page.tsx"; })[0];
    assert.strictEqual(blog.layer, "browser");
    assert.strictEqual(blog.boundary, "client");
    assert.ok(map.edges.some(function (e) {
      return e.from === "page:app/page.tsx" && e.to === "route:GET /api/orders" && e.relationship === "fetches";
    }));
  });

  it("SYSTEM.md names the framework routes with their boundary", function () {
    var md = fs.readFileSync(path.join(outDir, "SYSTEM.md"), "utf8");
    assert.ok(md.indexOf("Framework routes (Next.js App Router)") !== -1, md);
    assert.ok(md.indexOf("GET /blog/{slug} — client — app/blog/[slug]/page.tsx") !== -1, md);
    assert.ok(md.indexOf("GET / — server — app/page.tsx") !== -1, md);
  });
});
