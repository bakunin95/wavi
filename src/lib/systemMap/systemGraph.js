"use strict";
// Assembler: turns the file graph into the typed system graph — routes, handlers,
// services, tables, columns, cache keys, external services, env vars, pages,
// auth boundaries — plus the risks and change impact the map reports.
// The dashboard and MCP are consumers of this same object; the writers only render it.
var fs = require("fs");
var path = require("path");
var prismaSchema = require("./prismaSchema");
var routeFlows = require("./routeFlows");
var cacheMap = require("./cacheMap");
var envMatrix = require("./envMatrix");
var viewsMod = require("./views");
var stableId = require("../stableId");

var SKIP_DIRS = ["node_modules", ".git", ".wavi", "dist", "build", ".next"];
var READ_OPS = ["findUnique", "findMany", "findFirst", "count", "aggregate", "groupBy"];
var WRITE_OPS = ["create", "update", "upsert", "delete", "deleteMany", "updateMany"];
var KNOWN_DEPS = {
  "ioredis": "Redis",
  "redis": "Redis",
  "pg": "Postgres",
  "mongoose": "MongoDB",
  "stripe": "Stripe",
  "openai": "OpenAI",
  "twilio": "Twilio",
  "@sendgrid/mail": "SendGrid",
  "amqplib": "RabbitMQ"
};

function findSchemaFiles(rootFolder) {
  var found = [];
  function walk(dir) {
    var entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch (e) {
      return;
    }
    entries.forEach(function (entry) {
      if (SKIP_DIRS.indexOf(entry.name) !== -1) return;
      var full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.isFile() && /\.prisma$/.test(entry.name)) found.push(full);
    });
  }
  walk(rootFolder);
  return found;
}

function flattenSteps(steps, out) {
  out = out || [];
  steps.forEach(function (s) {
    out.push(s);
    if (s.children) flattenSteps(s.children, out);
  });
  return out;
}

/** Files of the repo, from the graph, with their capabilities. */
function fileList(graph) {
  return (graph.nodes || []).filter(function (n) { return n.path || n.file; });
}

/**
 * Build the whole system map.
 * @param {{ rootFolder: string, graph: { nodes: Array, edges: Array } }} input
 * @returns the system map object (see docs/SYSTEM_MAP.md for the shape)
 */
function buildSystemMap(input) {
  var rootFolder = input.rootFolder;
  var graph = input.graph || { nodes: [], edges: [] };

  var schemas = findSchemaFiles(rootFolder).map(function (file) {
    return { file: path.relative(rootFolder, file).replace(/\\/g, "/"), schema: prismaSchema.parseSchema(fs.readFileSync(file, "utf8")) };
  });
  var schema = { provider: null, models: [], enums: [] };
  schemas.forEach(function (entry) {
    if (entry.schema.provider) schema.provider = entry.schema.provider;
    entry.schema.models.forEach(function (m) {
      if (!schema.models.some(function (x) { return x.name === m.name; })) schema.models.push(m);
    });
    entry.schema.enums.forEach(function (e) {
      if (!schema.enums.some(function (x) { return x.name === e.name; })) schema.enums.push(e);
    });
  });

  var flows = routeFlows.buildFlows({ rootFolder: rootFolder, graph: graph, schema: schema }).flows;
  var cache = cacheMap.buildCacheMap({ graph: graph, flows: flows, rootFolder: rootFolder });
  var env = envMatrix.buildEnvMatrix({ rootFolder: rootFolder, graph: graph });
  var middlewareLocals = viewsMod.findMiddlewareLocals(rootFolder);
  var views = viewsMod.buildViews({ rootFolder: rootFolder, flows: flows, middlewareLocals: middlewareLocals });

  // Tables: readers/writers from db capabilities, flows that touch them, orphans.
  var tables = schema.models.map(function (model) {
    var readers = [];
    var writers = [];
    fileList(graph).forEach(function (node) {
      var rel = node.path || node.file;
      (node.capabilities || []).forEach(function (cap) {
        if (cap.kind !== "db") return;
        var capModel = (cap.detail || "").replace(/^model=/, "");
        if (capModel !== model.name && capModel.toLowerCase() !== model.name.toLowerCase()) return;
        var op = (cap.name.split(".").pop() || "");
        if (READ_OPS.indexOf(op) !== -1 && readers.indexOf(rel) === -1) readers.push(rel);
        if (WRITE_OPS.indexOf(op) !== -1 && writers.indexOf(rel) === -1) writers.push(rel);
      });
    });
    var touchingFlows = flows.filter(function (f) { return f.tables.indexOf(model.table) !== -1; })
      .map(function (f) { return f.method + " " + f.fullPath; });
    return {
      model: model.name,
      table: model.table,
      fields: model.fields,
      indexes: model.indexes,
      readers: readers.sort(),
      writers: writers.sort(),
      flows: touchingFlows,
      orphan: readers.length === 0 && writers.length === 0 && touchingFlows.length === 0
    };
  });

  var er = prismaSchema.erEdges(schema.models);

  // Boundaries: public vs protected vs admin routes; pages; client-exposed env.
  // A Next.js App Router page is a page too — its `framework-route` capability
  // carries the URL and the server/client boundary, so it lands here with
  // route + boundary instead of only a component name.
  var pages = [];
  fileList(graph).forEach(function (node) {
    var rel = node.path || node.file;
    var component = (node.capabilities || []).filter(function (c) { return c.kind === "component"; })[0];
    var fetches = (node.capabilities || []).filter(function (c) { return c.kind === "network" && c.detail; });
    var fwRoute = (node.capabilities || []).filter(function (c) { return c.kind === "framework-route"; })[0];
    if (component || fetches.length || fwRoute) {
      var page = {
        file: rel,
        component: component ? component.name : null,
        fetches: fetches.map(function (c) { return { method: c.name, url: c.detail, line: c.line }; })
      };
      if (fwRoute) {
        page.route = fwRoute.name.replace(/^GET /, "");
        var boundary = /boundary=([a-z]+)/.exec(fwRoute.detail || "");
        page.boundary = boundary ? boundary[1] : "server";
      }
      pages.push(page);
    }
  });
  var publicRoutes = flows.filter(function (f) { return f.middleware.length === 0; });
  var protectedRoutes = flows.filter(function (f) { return f.middleware.length > 0; });
  var adminRoutes = flows.filter(function (f) {
    return /admin/i.test(f.fullPath) || /admin/i.test(f.handler.file || "");
  });

  // The framework the routes belong to, for the Runtime line in SYSTEM.md:
  // Next.js when any App Router evidence exists (a framework-route or
  // boundary capability); Express when route capabilities exist and nothing
  // says Next.js; null when no routes were found at all. Known gap: a
  // route.ts-only Next.js app has no framework-route/boundary capability, so
  // its routes read as Express until the App Router file check lands (open
  // PR #87 carries the frameworkRoutes helper for that).
  var framework = null;
  fileList(graph).forEach(function (node) {
    var caps = node.capabilities || [];
    var hasFwRoute = caps.some(function (c) { return c.kind === "framework-route"; });
    var hasBoundary = caps.some(function (c) { return c.kind === "boundary"; });
    var hasRoute = caps.some(function (c) { return c.kind === "route"; });
    if (hasFwRoute || hasBoundary) { framework = "next"; return; }
    if (hasRoute && !framework) framework = "express";
  });

  // Risks.
  var risks = [];
  cache.keys.forEach(function (key) {
    key.risks.forEach(function (risk) {
      risks.push({ severity: "high", text: "Cache " + key.key + ": " + risk, key: key.key });
    });
  });
  tables.forEach(function (t) {
    if (t.orphan) risks.push({ severity: "medium", text: "Orphan table " + t.table + " (" + t.model + ") — never read or written by any code", table: t.table });
  });
  adminRoutes.forEach(function (f) {
    if (f.middleware.length === 0) {
      risks.push({ severity: "high", text: f.method + " " + f.fullPath + " has no auth middleware", route: f.method + " " + f.fullPath, file: f.file, line: f.line });
    }
  });
  // Auth middleware defined but never used as route middleware.
  var usedMiddleware = {};
  flows.forEach(function (f) { f.middleware.forEach(function (m) { usedMiddleware[m.name.split(".").pop()] = true; }); });
  fileList(graph).forEach(function (node) {
    var rel = node.path || node.file;
    if (rel.indexOf("/middleware/") === -1 && rel.indexOf("middleware/") !== 0) return;
    (node.methods || []).forEach(function (method) {
      var name = method.replace(/^\+/, "").split("(")[0];
      if (!/auth|admin/i.test(name)) return;
      if (!usedMiddleware[name]) {
        risks.push({ severity: "medium", text: "Auth middleware " + name + " is defined in " + rel + " but never used on any route", file: rel });
      }
    });
  });
  env.undeclared.forEach(function (name) {
    risks.push({ severity: "medium", text: "Env var " + name + " is read in code but not declared in .env.example", env: name });
  });
  env.unused.forEach(function (name) {
    risks.push({ severity: "info", text: "Env var " + name + " is declared in .env.example but never read in code", env: name });
  });
  // Views: a route that renders a template that does not exist 500s at
  // runtime; a template that uses a local no route passes renders it
  // undefined; a template nothing renders or includes is dead code.
  flows.forEach(function (f) {
    flattenSteps(f.steps).forEach(function (s) {
      if (s.kind === "response" && s.view && !s.viewFile) {
        risks.push({ severity: "medium", text: f.method + " " + f.fullPath + " renders view '" + s.view + "' but no such template exists", route: f.method + " " + f.fullPath, file: s.file, line: s.line });
      }
    });
  });
  views.forEach(function (v) {
    v.missingLocals.forEach(function (name) {
      risks.push({ severity: "medium", text: "View " + v.file + " uses '" + name + "' but no route passes it", file: v.file });
    });
    if (!v.used) {
      risks.push({ severity: "medium", text: "View " + v.file + " (" + v.engine + ") is never rendered by any route or included by another view", file: v.file });
    }
  });

  // Hotspots: most-imported files (fan-in over jsImport edges).
  var fanIn = {};
  (graph.edges || []).forEach(function (e) {
    if (e.relationship !== "jsImport") return;
    var to = e.to;
    fanIn[to] = (fanIn[to] || 0) + 1;
  });
  var hotspots = Object.keys(fanIn).sort(function (a, b) { return fanIn[b] - fanIn[a]; }).slice(0, 3)
    .map(function (file) { return { file: file, importedBy: fanIn[file] }; });

  // Impact: per table and per route, what breaks when it changes.
  var impact = {
    tables: tables.map(function (t) {
      var keys = cache.keys.filter(function (k) { return k.tables.indexOf(t.table) !== -1; }).map(function (k) { return k.key; });
      return { table: t.table, files: t.readers.concat(t.writers).filter(function (f, i, a) { return a.indexOf(f) === i; }).sort(), routes: t.flows, cacheKeys: keys };
    }),
    routes: flows.map(function (f) {
      var files = {};
      flattenSteps(f.steps).forEach(function (s) {
        if (s.file) files[s.file] = true;
        if (s.viewFile) files[s.viewFile] = true; // the template the route renders is part of what it touches
      });
      f.middleware.forEach(function (m) { if (m.file) files[m.file] = true; });
      if (f.handler.file) files[f.handler.file] = true;
      if (f.file) files[f.file] = true;
      return { route: f.method + " " + f.fullPath, files: Object.keys(files).sort(), tables: f.tables, cacheKeys: f.cacheKeys };
    })
  };

  // External services: from the datasource provider, the cache layer, external
  // capabilities, and known package deps.
  var externals = [];
  function addExternal(name, via) {
    // Case-insensitive: flow externals arrive lowercase ("twilio") while
    // KNOWN_DEPS spells them ("Twilio") — the same service listed twice.
    if (!externals.some(function (e) { return e.name.toLowerCase() === name.toLowerCase(); })) externals.push({ name: name, via: via });
  }
  if (schema.provider === "postgresql") addExternal("Postgres", "prisma datasource");
  if (schema.provider === "mysql") addExternal("MySQL", "prisma datasource");
  if (schema.provider === "mongodb") addExternal("MongoDB", "prisma datasource");
  if (cache.keys.length) addExternal("Redis", "cache keys");
  flows.forEach(function (f) { f.externals.forEach(function (s) { addExternal(s === "stripe" ? "Stripe" : s, "external call"); }); });
  env.dependencies.forEach(function (dep) {
    if (KNOWN_DEPS[dep.name]) addExternal(KNOWN_DEPS[dep.name], "package.json");
  });

  var map = {
    rootFolder: rootFolder,
    schemaFiles: schemas.map(function (s) { return s.file; }),
    provider: schema.provider,
    framework: framework,
    models: schema.models,
    enums: schema.enums,
    er: er,
    tables: tables,
    flows: flows,
    views: views,
    middlewareLocals: middlewareLocals,
    cache: cache,
    env: env,
    pages: pages,
    publicRoutes: publicRoutes.map(function (f) { return f.method + " " + f.fullPath; }),
    protectedRoutes: protectedRoutes.map(function (f) { return f.method + " " + f.fullPath; }),
    adminRoutes: adminRoutes.map(function (f) { return f.method + " " + f.fullPath; }),
    risks: risks,
    hotspots: hotspots,
    impact: impact,
    externals: externals,
    nodes: [],
    edges: []
  };
  var built = buildGraph(map);
  map.nodes = built.nodes;
  map.edges = built.edges;
  return map;
}

/** Typed nodes + edges (stable ids) for system-graph.json. */
function buildGraph(map) {
  var nodes = [];
  var edges = [];
  var seen = {};
  function addNode(id, kind, label, layer, extra) {
    if (seen[id]) return seen[id];
    var node = { id: id, kind: kind, label: label, layer: layer };
    if (extra) Object.keys(extra).forEach(function (k) { node[k] = extra[k]; });
    nodes.push(node);
    seen[id] = node;
    return node;
  }
  function addEdge(from, to, relationship, label) {
    var id = stableId.stableEdgeId(from, to, relationship, label);
    if (edges.some(function (e) { return e.id === id; })) return;
    edges.push({ id: id, from: from, to: to, relationship: relationship, label: label || relationship });
  }

  // Framework pages (Next.js App Router): a page node even when it fetches
  // nothing, with its route and boundary on it. A client page lives in the
  // browser layer, a server page on the server — that is the boundary, drawn.
  // This runs before the flows loop so the boundary layer wins over the
  // renderedBy default (every fetching page would otherwise land in "browser").
  // Its fetches edge to the matching route, same match as renderedBy below.
  map.pages.forEach(function (page) {
    if (!page.route) return;
    var pageId = "page:" + page.file;
    var layer = page.boundary === "client" ? "browser" : "server";
    addNode(pageId, "page", (page.component || page.file) + " (" + page.route + ")", layer,
      { file: page.file, route: page.route, boundary: page.boundary || "server" });
    page.fetches.forEach(function (fetch) {
      map.flows.forEach(function (flow) {
        if ((fetch.method || "GET") !== flow.method) return;
        if (routeFlows.pathPatternToRegExp(flow.fullPath).test(fetch.url)) {
          addEdge(pageId, "route:" + flow.method + " " + flow.fullPath, "fetches", fetch.url);
        }
      });
    });
  });

  map.flows.forEach(function (flow) {
    var routeId = "route:" + flow.method + " " + flow.fullPath;
    addNode(routeId, "route", flow.method + " " + flow.fullPath, "server", { file: flow.file, line: flow.line });    flow.middleware.forEach(function (mw) {
      var authId = "auth:" + mw.name;
      addNode(authId, "authBoundary", mw.name, "server", { file: mw.file, line: mw.line });
      addEdge(routeId, authId, "protected by", mw.name);
    });
    if (flow.handler.found) {
      var handlerId = "handler:" + flow.handler.file + "#" + flow.handler.name.split(".").pop();
      addNode(handlerId, "handler", flow.handler.name, "server", { file: flow.handler.file, line: flow.handler.line });
      addEdge(routeId, handlerId, "handled by", flow.handler.name);
      // Walk the step tree with the current function as context, so a db/cache
      // step inside orderService.findWithItems edges from the service, not the handler.
      var walkSteps = function (steps, context) {
        steps.forEach(function (s) {
          if (s.kind === "call") {
            var serviceId = "service:" + s.file + "#" + s.fn.split(".").pop();
            addNode(serviceId, "service", s.name, "server", { file: s.file, line: s.line });
            addEdge(context, serviceId, "calls", s.name);
            walkSteps(s.children || [], serviceId);
          } else if (s.kind === "db" && s.model && s.tables && s.tables[0]) {
            var tableId = "table:" + s.tables[0];
            addNode(tableId, "table", s.tables[0], "data");
            addEdge(context, tableId, WRITE_OPS.indexOf(s.op) !== -1 ? "writes" : "reads", s.name);
          } else if (s.kind === "cache" && s.key) {
            var cacheId = "cache:" + s.key;
            addNode(cacheId, "cacheKey", s.key, "data");
            addEdge(context, cacheId, s.op === "read" ? "reads" : s.op === "invalidate" ? "invalidates" : "writes", s.key);
          } else if (s.kind === "external") {
            var extId = "external:" + (s.service || s.name.split(".")[0]);
            addNode(extId, "externalService", s.service || s.name, "external");
            addEdge(context, extId, "calls", s.name);
          }
        });
      };
      walkSteps(flow.steps, handlerId);
      flow.middleware.forEach(function (mw) {
        var authId = "auth:" + mw.name;
        walkSteps(mw.steps, authId);
      });
    }
    flow.renderedBy.forEach(function (r) {
      var pageId = "page:" + r.file;
      addNode(pageId, "page", r.component || r.file, "browser", { file: r.file, line: r.line });
      addEdge(pageId, routeId, "fetches", r.url);
    });
  });

  // Server-rendered views: a view node per template (server layer — the
  // HTML is built on the server), a renders edge from each route that
  // res.render()s it, and includes/extends edges between templates.
  map.views.forEach(function (v) {
    var viewId = "view:" + v.file;
    addNode(viewId, "view", v.file, "server", { file: v.file, engine: v.engine });
    v.includes.forEach(function (inc) {
      if (!inc.file) return;
      addNode("view:" + inc.file, "view", inc.file, "server", { file: inc.file });
      addEdge(viewId, "view:" + inc.file, "includes", inc.view);
    });
    if (v.extends && v.extends.file) {
      addNode("view:" + v.extends.file, "view", v.extends.file, "server", { file: v.extends.file });
      addEdge(viewId, "view:" + v.extends.file, "extends", v.extends.view);
    }
  });
  map.flows.forEach(function (flow) {
    var routeId = "route:" + flow.method + " " + flow.fullPath;
    flattenSteps(flow.steps).forEach(function (s) {
      if (s.kind === "response" && s.viewFile) {
        addEdge(routeId, "view:" + s.viewFile, "renders", s.view);
      }
    });
  });

  map.tables.forEach(function (t) {
    var tableId = "table:" + t.table;
    addNode(tableId, "table", t.table, "data", { model: t.model });
    (t.fields || []).forEach(function (f) {
      var colId = tableId + "#column:" + f.name;
      addNode(colId, "column", f.name + " " + f.type, "data", { table: t.table, type: f.type });
      addEdge(tableId, colId, "has", f.name);
    });
  });
  map.er.forEach(function (e) {
    addEdge("table:" + e.to, "table:" + e.from, "references", e.label);
  });
  map.cache.keys.forEach(function (k) {
    var cacheId = "cache:" + k.key;
    addNode(cacheId, "cacheKey", k.key, "data");
    (k.tables || []).forEach(function (t) {
      addNode("table:" + t, "table", t, "data");
      addEdge(cacheId, "table:" + t, "caches", k.key);
    });
    if (map.externals.some(function (e) { return e.name === "Redis"; })) {
      addEdge(cacheId, "external:redis", "stored in", "Redis");
    }
  });
  map.tables.forEach(function (t) {
    if (map.provider === "postgresql" && map.externals.some(function (e) { return e.name === "Postgres"; })) {
      addEdge("table:" + t.table, "external:postgres", "stored in", "Postgres");
    }
  });
  map.externals.forEach(function (ext) {
    addNode("external:" + ext.name.toLowerCase(), "externalService", ext.name, "external", { via: ext.via });
  });
  map.env.vars.forEach(function (v) {
    addNode("env:" + v.name, "envVar", v.name, "server", { clientExposed: v.clientExposed, declared: v.declared });
  });

  return { nodes: nodes, edges: edges };
}

module.exports = { buildSystemMap: buildSystemMap, findSchemaFiles: findSchemaFiles };
