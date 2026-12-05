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
      ["ALL /api/health", "GET /api/orders", "POST /api/orders", "GET /api/posts/{id}",
       "GET /api/users", "POST /api/users"]);
    map.flows.forEach(function (flow) {
      assert.ok(flow.handler.found, flow.method + " " + flow.fullPath);
      assert.strictEqual(flow.confidence, "static");
    });
    var get = map.flows.filter(function (f) { return f.method === "GET" && f.fullPath === "/api/orders"; })[0];
    assert.strictEqual(get.handler.name, "GET");
    assert.strictEqual(get.file, "app/api/orders/route.ts");
    // Pages Router API routes: the default export is the handler. A named
    // export keeps its name; an anonymous arrow stays "default".
    var users = map.flows.filter(function (f) { return f.method === "GET" && f.fullPath === "/api/users"; })[0];
    assert.strictEqual(users.handler.name, "handler");
    assert.strictEqual(users.handler.file, "pages/api/users.js");
    assert.strictEqual(users.handler.found, true);
    var health = map.flows.filter(function (f) { return f.fullPath === "/api/health"; })[0];
    assert.strictEqual(health.method, "ALL");
    assert.strictEqual(health.handler.name, "default");
    assert.strictEqual(health.handler.found, true);
    // The Pages home fetches the users API, so it renders that route.
    assert.ok(users.renderedBy.some(function (r) { return r.file === "pages/index.js"; }),
      JSON.stringify(users.renderedBy));
  });

  it("lists the pages with their route and boundary", function () {
    var fw = map.pages.filter(function (p) { return p.route; })
      .map(function (p) { return p.route + "|" + p.boundary + "|" + p.file; }).sort();
    assert.deepStrictEqual(fw, [
      "/about|server|app/(marketing)/about/page.tsx",
      "/about|server|pages/about.js",
      "/blog/{slug}|client|app/blog/[slug]/page.tsx",
      "/blog/{slug}|server|pages/blog/[slug].js",
      "/|server|app/page.tsx",
      "/|server|pages/index.js"
    ]);
  });

  it("records the Pages Router data fetchers on the page", function () {
    var home = map.pages.filter(function (p) { return p.file === "pages/index.js"; })[0];
    assert.deepStrictEqual(home.data, ["getServerSideProps"]);
    var blog = map.pages.filter(function (p) { return p.file === "pages/blog/[slug].js"; })[0];
    assert.deepStrictEqual(blog.data, ["getStaticProps", "getStaticPaths"]);
    var about = map.pages.filter(function (p) { return p.file === "pages/about.js"; })[0];
    assert.strictEqual(about.data, undefined);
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
    assert.ok(md.indexOf("Framework routes (Next.js)") !== -1, md);
    assert.ok(md.indexOf("GET /blog/{slug} — client — app/blog/[slug]/page.tsx") !== -1, md);
    assert.ok(md.indexOf("GET / — server — app/page.tsx") !== -1, md);
    assert.ok(md.indexOf("GET /blog/{slug} — server (getStaticProps, getStaticPaths) — pages/blog/[slug].js") !== -1, md);
    assert.ok(md.indexOf("GET / — server (getServerSideProps) — pages/index.js") !== -1, md);
  });

  it("draws the Pages home fetching the users API route", function () {
    assert.ok(map.edges.some(function (e) {
      return e.from === "page:pages/index.js" && e.to === "route:GET /api/users" && e.relationship === "fetches";
    }));
  });
});

describe("framework routes: Pages Router paths", function () {
  it("maps pages and API routes from the file path", function () {
    assert.deepStrictEqual(frameworkRoutes.pagesRouteFromFile("pages/index.js"),
      { kind: "page", routePath: "/", framework: "next" });
    assert.deepStrictEqual(frameworkRoutes.pagesRouteFromFile("pages/about.tsx"),
      { kind: "page", routePath: "/about", framework: "next" });
    assert.deepStrictEqual(frameworkRoutes.pagesRouteFromFile("src/pages/blog/[slug].js"),
      { kind: "page", routePath: "/blog/{slug}", framework: "next" });
    assert.deepStrictEqual(frameworkRoutes.pagesRouteFromFile("pages/blog/[slug]/index.js"),
      { kind: "page", routePath: "/blog/{slug}", framework: "next" });
    assert.deepStrictEqual(frameworkRoutes.pagesRouteFromFile("pages/docs/[...slug].js"),
      { kind: "page", routePath: "/docs/{...slug}", framework: "next" });
    assert.deepStrictEqual(frameworkRoutes.pagesRouteFromFile("pages/api/users.js"),
      { kind: "route", routePath: "/api/users", framework: "next" });
    assert.deepStrictEqual(frameworkRoutes.pagesRouteFromFile("pages/api/auth/[...nextauth].ts"),
      { kind: "route", routePath: "/api/auth/{...nextauth}", framework: "next" });
    assert.deepStrictEqual(frameworkRoutes.pagesRouteFromFile("pages/api/index.js"),
      { kind: "route", routePath: "/api", framework: "next" });
  });

  it("ignores app shell, error pages, and non-pages files", function () {
    assert.strictEqual(frameworkRoutes.pagesRouteFromFile("pages/_app.js"), null);
    assert.strictEqual(frameworkRoutes.pagesRouteFromFile("pages/_document.js"), null);
    assert.strictEqual(frameworkRoutes.pagesRouteFromFile("pages/_error.js"), null);
    assert.strictEqual(frameworkRoutes.pagesRouteFromFile("pages/404.js"), null);
    assert.strictEqual(frameworkRoutes.pagesRouteFromFile("pages/500.js"), null);
    assert.strictEqual(frameworkRoutes.pagesRouteFromFile("pages/index.css"), null);
    assert.strictEqual(frameworkRoutes.pagesRouteFromFile("components/Nav.tsx"), null);
    assert.strictEqual(frameworkRoutes.pagesRouteFromFile("app/page.tsx"), null);
  });

  it("ignores a pages/ folder nested deeper than root or src/", function () {
    // A React SPA's client/src/pages/ holds plain components, not routes.
    assert.strictEqual(frameworkRoutes.pagesRouteFromFile("client/src/pages/OrdersPage.jsx"), null);
    assert.strictEqual(frameworkRoutes.pagesRouteFromFile("packages/web/pages/index.js"), null);
  });
});

describe("framework routes: Pages Router AST helpers", function () {
  function astOf(code) {
    return parseJs.parseProgram(code, "test.js", { locations: true });
  }

  it("finds exported data fetchers, both declaration forms", function () {
    assert.deepStrictEqual(
      frameworkRoutes.exportedDataFetchers(astOf(
        "export async function getServerSideProps() { return { props: {} }; }\n" +
        "export default function Home() { return null; }\n")),
      ["getServerSideProps"]);
    assert.deepStrictEqual(
      frameworkRoutes.exportedDataFetchers(astOf(
        "export const getStaticProps = async () => ({ props: {} });\n" +
        "export async function getStaticPaths() { return { paths: [] }; }\n")),
      ["getStaticProps", "getStaticPaths"]);
    assert.deepStrictEqual(
      frameworkRoutes.exportedDataFetchers(astOf(
        "export { getServerSideProps };\n" +
        "export default function Home() { return null; }\n")),
      []);
    assert.deepStrictEqual(
      frameworkRoutes.exportedDataFetchers(astOf("export function helper() {}\n")), []);
  });

  it("finds the default export function, named or anonymous", function () {
    var named = frameworkRoutes.defaultExportFunction(astOf(
      "export default function handler(req, res) { return res.json({}); }\n"));
    assert.ok(named && named.id && named.id.name === "handler");
    var arrow = frameworkRoutes.defaultExportFunction(astOf(
      "export default async (req, res) => { return res.json({}); };\n"));
    assert.ok(arrow && arrow.type === "ArrowFunctionExpression");
    var reExport = frameworkRoutes.defaultExportFunction(astOf(
      "function handler(req, res) { return res.json({}); }\n" +
      "export default handler;\n"));
    assert.ok(reExport && reExport.id && reExport.id.name === "handler");
    assert.strictEqual(frameworkRoutes.defaultExportFunction(astOf(
      "export function handler(req, res) {}\n")), null);
  });

  it("reads the methods a handler dispatches on, from === and switch", function () {
    assert.deepStrictEqual(
      frameworkRoutes.pagesApiMethods(astOf(
        "export default function handler(req, res) {\n" +
        "  if (req.method === \"GET\") { return res.json([]); }\n" +
        "  if (\"POST\" === req.method) { return res.json({}); }\n" +
        "}\n")),
      ["GET", "POST"]);
    assert.deepStrictEqual(
      frameworkRoutes.pagesApiMethods(astOf(
        "export default function handler(req, res) {\n" +
        "  switch (req.method) {\n" +
        "    case \"DELETE\": return res.json({});\n" +
        "    default: return res.json({});\n" +
        "  }\n" +
        "}\n")),
      ["DELETE"]);
    assert.deepStrictEqual(
      frameworkRoutes.pagesApiMethods(astOf(
        "export default function handler(req, res) { return res.json({}); }\n")), []);
    // A bare string comparison is not a method dispatch.
    assert.deepStrictEqual(
      frameworkRoutes.pagesApiMethods(astOf(
        "export default function handler(req, res) {\n" +
        "  if (req.query.kind === \"GET\") { return res.json({}); }\n" +
        "  return res.json({});\n" +
        "}\n")), []);
  });
});

describe("framework routes: Pages Router capabilities", function () {
  it("API routes become one route per dispatched method, or one ALL route", function () {
    var users = collect(
      "export default function handler(req, res) {\n" +
      "  if (req.method === \"GET\") { return res.status(200).json([]); }\n" +
      "  if (req.method === \"POST\") { return res.status(201).json({}); }\n" +
      "}\n",
      "pages/api/users.js");
    assert.deepStrictEqual(users.filter(function (c) { return c.kind === "route"; })
      .map(function (c) { return c.name; }), ["GET /api/users", "POST /api/users"]);
    users.filter(function (c) { return c.kind === "route"; }).forEach(function (c) {
      assert.strictEqual(c.detail, "handler=default");
    });
    var health = collect(
      "export default async (req, res) => { return res.status(200).json({ ok: true }); };\n",
      "pages/api/health.js");
    assert.deepStrictEqual(health.filter(function (c) { return c.kind === "route"; })
      .map(function (c) { return c.name; }), ["ALL /api/health"]);
  });

  it("pages become framework-routes with their data fetchers in the detail", function () {
    var home = collect(
      "export async function getServerSideProps() { return { props: {} }; }\n" +
      "export default function Home() { return <main/>; }\n",
      "pages/index.js");
    assert.strictEqual(capOf(home, "framework-route", "GET /").detail,
      "framework=next; boundary=server; data=getServerSideProps");
    var blog = collect(
      "export async function getStaticProps() { return { props: {} }; }\n" +
      "export async function getStaticPaths() { return { paths: [] }; }\n" +
      "export default function Post() { return <article/>; }\n",
      "pages/blog/[slug].js");
    assert.strictEqual(capOf(blog, "framework-route", "GET /blog/{slug}").detail,
      "framework=next; boundary=server; data=getStaticProps,getStaticPaths");
    var plain = collect("export default function About() { return <main/>; }\n", "pages/about.js");
    assert.strictEqual(capOf(plain, "framework-route", "GET /about").detail,
      "framework=next; boundary=server");
  });

  it("app shell files get no framework capability", function () {
    var app = collect(
      "export default function MyApp({ Component, pageProps }) { return <Component {...pageProps} />; }\n",
      "pages/_app.js");
    assert.strictEqual(app.filter(function (c) { return c.kind === "framework-route" || c.kind === "route"; }).length, 0);
  });
});
