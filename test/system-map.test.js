"use strict";
// System map (vertical slice: Express + Prisma + Redis): the typed extractors and
// the `wavi map` outputs, tested against the demo shop in test/fixtures/system-map-shop.
var assert = require("assert");
var cp = require("child_process");
var fs = require("fs");
var os = require("os");
var path = require("path");

var parseJs = require("../src/lib/parseJs");
var caps = require("../src/parsers/javascript/capabilities");
var prismaSchema = require("../src/lib/systemMap/prismaSchema");
var routeFlows = require("../src/lib/systemMap/routeFlows");
var cacheMap = require("../src/lib/systemMap/cacheMap");
var envMatrix = require("../src/lib/systemMap/envMatrix");
var systemGraph = require("../src/lib/systemMap/systemGraph");

var BIN = path.resolve(__dirname, "..", "bin", "wavi");
var FIXTURE = path.join(__dirname, "fixtures", "system-map-shop");

function collect(code, file) {
  var ast = parseJs.parseProgram(code, file || "test.js", { locations: true });
  return caps.collect(ast, {}).capabilities;
}

function capOf(list, kind, name) {
  return list.filter(function (c) { return c.kind === kind && (!name || c.name === name); })[0];
}

describe("system map: capabilities", function () {
  it("routes record handler + middleware, mounts are their own kind", function () {
    var list = collect(
      "var express = require('express');\n" +
      "var router = express.Router();\n" +
      "var orderController = require('../controllers/orderController');\n" +
      "router.get('/:id', requireAuth, orderController.get);\n" +
      "router.post('/', orderController.create);\n" +
      "app.use('/api/orders', require('./routes/orders'));\n"
    );
    var get = capOf(list, "route", "GET /:id");
    assert.ok(get, JSON.stringify(list));
    assert.strictEqual(get.detail, "handler=orderController.get; middleware=requireAuth");
    assert.strictEqual(capOf(list, "route", "POST /").detail, "handler=orderController.create");
    var mount = capOf(list, "mount", "/api/orders");
    assert.ok(mount);
    assert.strictEqual(mount.detail, "router=./routes/orders");
  });

  it("routes with a backtick path count — a template literal with no ${} is a string", function () {
    // Real code writes app.post(`/signup`, ...) as often as app.post('/signup', ...).
    // The route detector used to read only string literals and silently dropped these.
    var list = collect(
      "var express = require('express');\n" +
      "var app = express();\n" +
      "app.post(`/signup`, async (req, res) => { res.json({}); });\n" +
      "app.delete(`/post/:id`, async (req, res) => {});\n"
    );
    assert.strictEqual(capOf(list, "route", "POST /signup").detail, "handler=inline");
    assert.strictEqual(capOf(list, "route", "DELETE /post/:id").detail, "handler=inline");
  });

  it("redis calls record key patterns, ops and TTLs", function () {
    var list = collect(
      "var Redis = require('ioredis');\n" +
      "var redis = new Redis();\n" +
      "redis.get('order:' + id);\n" +
      "redis.set(`order:${id}`, JSON.stringify(order), 'EX', 300);\n" +
      "redis.del('order:' + id);\n" +
      "redis.set('products:all', JSON.stringify(ps), 'EX', 60);\n"
    );
    var byDetail = {};
    list.filter(function (c) { return c.kind === "cache"; }).forEach(function (c) {
      byDetail[c.name + "|" + c.detail] = true;
    });
    assert.ok(byDetail["order:{id}|op=read"]);
    assert.ok(byDetail["order:{id}|op=write; ttl=300"]);
    assert.ok(byDetail["order:{id}|op=invalidate"]);
    assert.ok(byDetail["products:all|op=write; ttl=60"]);
    assert.strictEqual(list.filter(function (c) { return c.kind === "cache"; }).length, 4);
  });

  it("prisma calls record the model, stripe calls the external service", function () {
    var list = collect(
      "var PrismaClient = require('@prisma/client').PrismaClient;\n" +
      "var prisma = new PrismaClient();\n" +
      "var stripe = require('stripe')(process.env.STRIPE_SECRET);\n" +
      "prisma.order.findUnique({ where: { id: id } });\n" +
      "prisma.user.count();\n" +
      "stripe.paymentIntents.retrieve('pi_1');\n"
    );
    assert.strictEqual(capOf(list, "db", "prisma.order.findUnique").detail, "model=order");
    assert.strictEqual(capOf(list, "db", "prisma.user.count").detail, "model=user");
    assert.strictEqual(capOf(list, "external", "stripe.paymentIntents.retrieve").detail, "stripe");
  });

  it("fetch URLs normalise dynamic parts to {name} patterns", function () {
    var list = collect("fetch('/api/orders/' + props.id).then(function (r) { return r.json(); });\nfetch(`/api/orders/${id}`);\n");
    assert.deepStrictEqual(list.filter(function (c) { return c.kind === "network"; }).map(function (c) { return c.detail; }),
      ["/api/orders/{id}", "/api/orders/{id}"]);
  });
});

describe("system map: prisma schema", function () {
  var schema;
  before(function () {
    schema = prismaSchema.parseSchema(fs.readFileSync(path.join(FIXTURE, "prisma", "schema.prisma"), "utf8"));
  });

  it("parses models, @@map tables, indexes and enums", function () {
    assert.strictEqual(schema.provider, "postgresql");
    assert.deepStrictEqual(schema.models.map(function (m) { return m.name + "->" + m.table; }),
      ["User->users", "Order->orders", "OrderItem->order_items", "Product->products", "AuditLog->audit_logs"]);
    assert.strictEqual(schema.models[1].indexes.length, 2);
    assert.deepStrictEqual(schema.enums[0].values, ["PENDING", "PAID", "SHIPPED", "REFUNDED"]);
  });

  it("parses relations and derives ER edges", function () {
    var order = schema.models[1];
    assert.deepStrictEqual(order.fields[2].relation, { fields: ["userId"], references: ["id"] });
    assert.deepStrictEqual(prismaSchema.erEdges(schema.models).map(function (e) { return e.from + "->" + e.to; }),
      ["User->Order", "Order->OrderItem", "Product->OrderItem"]);
  });
});

describe("system map: flows, cache and env on the fixture", function () {
  var graph;
  var map;
  before(function () {
    var tmp = fs.mkdtempSync(path.join(os.tmpdir(), "wavi-map-test-"));
    cp.execFileSync(process.execPath, [BIN, FIXTURE, path.join(tmp, "g.mmd"), "--no-svg", "--no-cache"], { stdio: "pipe" });
    graph = JSON.parse(fs.readFileSync(path.join(tmp, "wavi-graph.json"), "utf8"));
    map = systemGraph.buildSystemMap({ rootFolder: FIXTURE, graph: graph });
    fs.rmSync(tmp, { recursive: true, force: true });
  });

  it("resolves the order flow end to end, statically", function () {
    var flow = map.flows.filter(function (f) { return f.fullPath === "/api/orders/:id"; })[0];
    assert.ok(flow, JSON.stringify(map.flows.map(function (f) { return f.method + " " + f.fullPath; })));
    assert.strictEqual(flow.confidence, "static");
    assert.deepStrictEqual(flow.middleware.map(function (m) { return m.name; }), ["requireAuth"]);
    assert.strictEqual(flow.handler.name, "orderController.get");
    var flat = [];
    (function walk(steps) { steps.forEach(function (s) { flat.push(s); if (s.children) walk(s.children); }); })(flow.steps);
    assert.ok(flat.some(function (s) { return s.kind === "cache" && s.key === "order:{id}" && s.op === "read"; }));
    assert.ok(flat.some(function (s) { return s.kind === "cache" && s.key === "order:{id}" && s.op === "write" && s.ttl === 300; }));
    assert.ok(flat.some(function (s) { return s.kind === "db" && s.name === "prisma.order.findUnique" && s.tables.join(",") === "orders,order_items"; }));
    assert.ok(flat.some(function (s) { return s.kind === "external" && s.name === "stripe.paymentIntents.retrieve"; }));
    assert.deepStrictEqual(flow.invalidatedBy.filter(function (i) { return i.key === "order:{id}"; }).map(function (i) { return i.by; }), ["updateStatus"]);
    assert.deepStrictEqual(flow.invalidatedBy.filter(function (i) { return i.key === "session:{sid}"; }).map(function (i) { return i.by; }), ["logout"]);
    assert.deepStrictEqual(flow.renderedBy.map(function (r) { return r.component; }), ["OrderDetail"]);
  });

  it("flags the refund flow: it writes orders without invalidating order:{id}", function () {
    var key = map.cache.keys.filter(function (k) { return k.key === "order:{id}"; })[0];
    assert.ok(key.risks.some(function (r) { return r.indexOf("POST /api/orders/:id/refund") !== -1; }), JSON.stringify(key.risks));
    var products = map.cache.keys.filter(function (k) { return k.key === "products:all"; })[0];
    assert.deepStrictEqual(products.risks, []);
    assert.strictEqual(products.ttl, 60);
    assert.deepStrictEqual(map.cache.keys.map(function (k) { return k.key; }).sort(),
      ["order:{id}", "products:all", "session:{sid}"]);
  });

  it("finds the orphan table, the unprotected admin route and the unused middleware", function () {
    assert.ok(map.tables.filter(function (t) { return t.table === "audit_logs"; })[0].orphan);
    assert.ok(!map.tables.filter(function (t) { return t.table === "order_items"; })[0].orphan);
    assert.ok(map.risks.some(function (r) { return r.text.indexOf("GET /api/admin/stats has no auth") !== -1; }));
    assert.ok(map.risks.some(function (r) { return r.text.indexOf("requireAdmin") !== -1 && r.text.indexOf("never used") !== -1; }));
    assert.ok(map.risks.some(function (r) { return r.text.indexOf("SESSION_SECRET") !== -1; }));
    assert.ok(!map.risks.some(function (r) { return r.text.indexOf("DATABASE_URL") !== -1; }), JSON.stringify(map.risks));
  });

  it("env matrix: schema env counts as referenced, NEXT_PUBLIC_ is client-exposed", function () {
    var db = map.env.vars.filter(function (v) { return v.name === "DATABASE_URL"; })[0];
    assert.ok(db.declared);
    assert.ok(db.referencedBy.some(function (f) { return f.indexOf("schema.prisma") !== -1; }));
    assert.ok(map.env.vars.filter(function (v) { return v.name === "NEXT_PUBLIC_API_URL"; })[0].clientExposed);
    assert.deepStrictEqual(map.publicRoutes, ["GET /api/admin/stats", "POST /api/auth/login", "POST /api/auth/logout", "GET /api/products"]);
  });

  it("system graph has the typed kinds with stable ids", function () {
    var kinds = {};
    map.nodes.forEach(function (n) { kinds[n.kind] = (kinds[n.kind] || 0) + 1; });
    assert.strictEqual(kinds.route, 8);
    assert.strictEqual(kinds.table, 5);
    assert.strictEqual(kinds.cacheKey, 3);
    assert.strictEqual(kinds.externalService, 3);
    assert.strictEqual(kinds.page, 2);
    assert.strictEqual(kinds.authBoundary, 1);
    assert.strictEqual(kinds.column, 28);
    assert.ok(map.edges.some(function (e) { return e.from === "route:GET /api/orders/:id" && e.to.indexOf("handler:") === 0; }));
    assert.ok(map.edges.some(function (e) { return e.relationship === "writes" && e.to === "table:orders"; }));
    assert.ok(map.edges.some(function (e) { return e.from === "page:client/src/pages/OrderDetail.jsx"; }));
  });
});

describe("system map: one file, several graph nodes", function () {
  // A file with 2+ graph nodes (file record + member class/type) used to lose
  // capabilities: fileIndex kept only the last node per path, so a file whose
  // member node sorted after its file node mapped 0 routes though the graph
  // held them (json-server: 0 of 9; express/examples: 44 of 53, all 5 auth
  // routes gone). Capabilities from every node for a path must merge.
  var tmp;
  var fileNode;
  var memberNode;
  before(function () {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), "wavi-fileindex-test-"));
    fs.writeFileSync(path.join(tmp, "server.js"),
      "var express = require('express');\n" +
      "var app = express();\n" +
      "app.get('/todos', function (req, res) { res.json([]); });\n" +
      "app.post('/todos', function (req, res) { res.json({}); });\n" +
      "module.exports = app;\n");
    fileNode = { id: "file:server.js", key: 1, name: "server.js", type: "file",
      file: "server.js", path: "server.js", isGlobal: true,
      capabilities: [
        { kind: "route", name: "GET /todos", detail: "handler=inline", line: 3 },
        { kind: "route", name: "POST /todos", detail: "handler=inline", line: 4 }
      ] };
    memberNode = { id: "type:Todo", key: 2, name: "Todo", type: "type",
      file: "server.js", path: "server.js", isGlobal: false,
      capabilities: [{ kind: "type", name: "Todo", detail: "", line: 1 }] };
  });
  after(function () { fs.rmSync(tmp, { recursive: true, force: true }); });

  function flowsFor(nodes) {
    return routeFlows.buildFlows({ rootFolder: tmp, graph: { nodes: nodes, edges: [] }, schema: { models: [] } }).flows;
  }

  it("keeps routes when the member node sorts after the file node", function () {
    var flows = flowsFor([fileNode, memberNode]);
    assert.deepStrictEqual(flows.map(function (f) { return f.method + " " + f.fullPath; }),
      ["GET /todos", "POST /todos"]);
  });

  it("keeps routes when the member node sorts before the file node", function () {
    var flows = flowsFor([memberNode, fileNode]);
    assert.deepStrictEqual(flows.map(function (f) { return f.method + " " + f.fullPath; }),
      ["GET /todos", "POST /todos"]);
  });

  it("does not double-count a capability present on both nodes", function () {
    var dup = { id: "file:server.js#2", key: 3, name: "server.js", type: "file",
      file: "server.js", path: "server.js", isGlobal: true,
      capabilities: [{ kind: "route", name: "GET /todos", detail: "handler=inline", line: 3 }] };
    var flows = flowsFor([fileNode, dup, memberNode]);
    assert.deepStrictEqual(flows.map(function (f) { return f.method + " " + f.fullPath; }),
      ["GET /todos", "POST /todos"]);
  });
});

describe("system map: Runtime line", function () {
  function runtimeLine(fixture) {
    var tmp = fs.mkdtempSync(path.join(os.tmpdir(), "wavi-runtime-line-"));
    var out = path.join(tmp, "map");
    cp.execFileSync(process.execPath, [BIN, "map", fixture, out, "--no-cache"], { stdio: "pipe" });
    var md = fs.readFileSync(path.join(out, "SYSTEM.md"), "utf8");
    var section = md.split("## Runtime")[1].split("##")[0];
    fs.rmSync(tmp, { recursive: true, force: true });
    return section;
  }

  it("keeps the full chain for the Express + Prisma shop", function () {
    var section = runtimeLine(FIXTURE);
    assert.ok(section.indexOf("Browser → Express server → API routes → Prisma → Postgres") !== -1, section);
    assert.ok(section.indexOf("↘ Redis") !== -1, section);
    assert.ok(section.indexOf("↘ Stripe") !== -1, section);
  });

  it("names no database when no schema was parsed", function () {
    // The old line hardcoded "→ Prisma → Postgres" on every app, including
    // the 4 of 5 real-test repos that have neither.
    var section = runtimeLine(path.join(__dirname, "fixtures", "observe-app"));
    assert.ok(section.indexOf("Client → Express server → API routes") !== -1, section);
    assert.strictEqual(section.indexOf("Prisma"), -1, section);
    assert.strictEqual(section.indexOf("Postgres"), -1, section);
  });

  it("names the Next.js server when the framework is next", function () {
    // Synthetic map: the App Router fixture lives on open PR #87, so the
    // rendering path is covered here until that lands.
    var mapWriter = require("../src/lib/systemMap/mapWriter");
    function emptyMap(over) {
      var base = {
        pages: [], flows: [], tables: [], cache: { keys: [] }, externals: [],
        provider: null, framework: null,
        publicRoutes: [], protectedRoutes: [], adminRoutes: [],
        env: { vars: [] }, risks: [], impact: { tables: [] }
      };
      Object.keys(over || {}).forEach(function (k) { base[k] = over[k]; });
      return base;
    }
    var next = mapWriter.renderSystemMd(emptyMap({ framework: "next", pages: [{ file: "app/page.tsx" }] }));
    var nextSection = next.split("## Runtime")[1].split("##")[0];
    assert.ok(nextSection.indexOf("Browser → Next.js server → no API routes") !== -1, nextSection);
    var empty = mapWriter.renderSystemMd(emptyMap({}));
    var emptySection = empty.split("## Runtime")[1].split("##")[0];
    assert.ok(emptySection.indexOf("Client → no API routes") !== -1, emptySection);
    assert.strictEqual(emptySection.indexOf("Prisma"), -1, emptySection);
  });
});

describe("system map: wavi map golden run", function () {
  it("writes SYSTEM.md, system.mmd, data.mmd, cache.md, impact.md and system-graph.json", function () {
    var tmp = fs.mkdtempSync(path.join(os.tmpdir(), "wavi-map-golden-"));
    var out = path.join(tmp, "map");
    cp.execFileSync(process.execPath, [BIN, "map", FIXTURE, out, "--no-cache"], { stdio: "pipe" });
    ["SYSTEM.md", "system.mmd", "data.mmd", "cache.md", "impact.md", "system-graph.json"].forEach(function (name) {
      assert.ok(fs.existsSync(path.join(out, name)), name + " missing");
    });
    var systemMd = fs.readFileSync(path.join(out, "SYSTEM.md"), "utf8");
    assert.ok(systemMd.indexOf("GET /api/orders/:id") !== -1);
    assert.ok(systemMd.indexOf("stripe.paymentIntents.retrieve") !== -1);
    assert.ok(systemMd.indexOf("Not invalidated on POST /api/orders/:id/refund") !== -1);
    assert.ok(systemMd.indexOf("GET /api/admin/stats has no auth middleware") !== -1);
    var dataMmd = fs.readFileSync(path.join(out, "data.mmd"), "utf8");
    assert.ok(dataMmd.indexOf("User ||--o{ Order : orders") !== -1);
    assert.ok(dataMmd.indexOf("audit_logs is never read or written") !== -1);
    var cacheMd = fs.readFileSync(path.join(out, "cache.md"), "utf8");
    assert.ok(cacheMd.indexOf("`order:{id}`") !== -1);
    assert.ok(cacheMd.indexOf("300s") !== -1);
    var sysMmd = fs.readFileSync(path.join(out, "system.mmd"), "utf8");
    assert.ok(sysMmd.indexOf("OrderDetail") !== -1);
    assert.ok(sysMmd.indexOf("stripe") !== -1);
    fs.rmSync(tmp, { recursive: true, force: true });
  });
});
