"use strict";
// Leaf module: reads a JS/TS AST and answers "what does this file do?".
// It does not touch the model; the parser applies the facts through db.addCapability() and relations.
// Everything here is static: no execution, no guessing at intent.

var astWalk = require("../../lib/astWalk");
var frameworkRoutes = require("../../lib/systemMap/frameworkRoutes");

function stringLiteral(node) {
  if (!node) return "";
  if ((node.type === "Literal" || node.type === "StringLiteral") && typeof node.value === "string") return node.value;
  // A template literal with no ${...} is a plain string: `/signup` === "/signup".
  if (node.type === "TemplateLiteral" && node.quasis && node.quasis.length === 1 && (!node.expressions || node.expressions.length === 0)) {
    return node.quasis[0].value.cooked != null ? node.quasis[0].value.cooked : node.quasis[0].value.raw;
  }
  return "";
}

function numberLiteral(node) {
  if (!node) return null;
  if (node.type === "Literal" && typeof node.value === "number") return node.value;
  return null;
}

function lineOf(node) {
  return node && node.loc && node.loc.start ? node.loc.start.line : undefined;
}

/** Dotted name of an expression: localStorage.setItem, document.querySelector, app.get. */
function calleeName(node) {
  if (!node) return "";
  if (node.type === "Identifier") return node.name;
  if (node.type === "ThisExpression") return "this";
  if (node.type === "MemberExpression") {
    var object = calleeName(node.object);
    var property = node.computed ? "" : (node.property && node.property.name ? node.property.name : "");
    if (object && property) return object + "." + property;
    return object || property;
  }
  if (node.type === "ChainExpression") return calleeName(node.expression);
  if (node.type === "CallExpression") return calleeName(node.callee) + "()";
  if (node.type === "NewExpression") return "new " + calleeName(node.callee);
  return "";
}

/** Readable description of an expression used as a target, e.g. `document.querySelector("#save")`. */
function describe(node) {
  if (!node) return "";
  if (node.type === "CallExpression") {
    var callee = calleeName(node.callee);
    var first = stringLiteral(node.arguments && node.arguments[0]);
    return callee + (first ? "(" + first + ")" : "()");
  }
  return calleeName(node);
}

/** Object literal property value by key name, e.g. { method: "POST" }. */
function objectProperty(node, key) {
  if (!node || node.type !== "ObjectExpression" || !node.properties) return null;
  for (var i = 0; i < node.properties.length; i++) {
    var prop = node.properties[i];
    if (!prop || prop.type !== "Property") continue;
    var name = prop.key && (prop.key.name || prop.key.value);
    if (name === key) return prop.value;
  }
  return null;
}

function hasJsx(node) {
  var found = false;
  if (!node) return false;
  astWalk.simple(node, {
    JSXElement: function () { found = true; },
    JSXFragment: function () { found = true; }
  });
  return found;
}

/** Local name of an imported binding -> raw module source. */
function collectImportBindings(ast) {
  var bindings = {};
  astWalk.simple(ast, {
    ImportDeclaration: function (node) {
      var source = node.source && node.source.value;
      if (!source) return;
      (node.specifiers || []).forEach(function (spec) {
        if (spec.local && spec.local.name) bindings[spec.local.name] = source;
      });
    }
  });
  return bindings;
}

/** Module source of a require() expression, incl. require("x")(...) and require("x").prop. */
function requireSource(node) {
  if (!node) return null;
  if (node.type === "CallExpression" && node.callee && node.callee.type === "Identifier" && node.callee.name === "require") {
    return stringLiteral(node.arguments && node.arguments[0]);
  }
  if (node.type === "CallExpression") return requireSource(node.callee);
  if (node.type === "MemberExpression") return requireSource(node.object);
  return null;
}

/** Local name -> module source for `var x = require("mod")` (incl. require("mod")(...)). */
function collectRequireBindings(ast) {
  var bindings = {};
  astWalk.simple(ast, {
    VariableDeclarator: function (node) {
      if (!node.id || node.id.type !== "Identifier" || !node.init) return;
      var source = requireSource(node.init);
      if (source) bindings[node.id.name] = source;
    }
  });
  return bindings;
}

/** Local name -> constructor name for `var x = new Ctor(...)`. */
function collectNewBindings(ast) {
  var instances = {};
  astWalk.simple(ast, {
    VariableDeclarator: function (node) {
      if (!node.id || node.id.type !== "Identifier" || !node.init) return;
      if (node.init.type !== "NewExpression") return;
      instances[node.id.name] = calleeName(node.init.callee);
    }
  });
  return instances;
}

/**
 * Normalise a URL/key expression to a pattern: "/api/orders/" + id -> "/api/orders/{id}",
 * `order:${id}` -> "order:{id}". Literals pass through unchanged.
 */
function urlPattern(node) {
  if (!node) return "";
  var lit = stringLiteral(node);
  if (lit) return lit;
  if (node.type === "TemplateLiteral") {
    var out = "";
    (node.quasis || []).forEach(function (q, i) {
      out += q.value && q.value.cooked != null ? q.value.cooked : "";
      var expr = (node.expressions || [])[i];
      if (expr) out += "{" + (expr.type === "Identifier" ? expr.name : "?") + "}";
    });
    return out;
  }
  if (node.type === "BinaryExpression" && node.operator === "+") {
    return urlPattern(node.left) + urlPattern(node.right);
  }
  if (node.type === "Identifier") return "{" + node.name + "}";
  if (node.type === "MemberExpression") {
    var prop = node.property && (node.property.name || node.property.value);
    return "{" + (prop || "?") + "}";
  }
  return "";
}

/** Readable name of a route argument: an identifier, a dotted member, or "inline" for a function. */
function argName(node) {
  if (!node) return "";
  if (node.type === "Identifier") return node.name;
  if (node.type === "MemberExpression") return calleeName(node);
  if (node.type === "FunctionExpression" || node.type === "ArrowFunctionExpression") return "inline";
  return "";
}

/** Object a route is registered on: app/router/server/api/route, or a name ending in Router. */
function isRouteObject(name) {
  if (!name) return false;
  if (["app", "router", "server", "api", "route"].indexOf(name) !== -1) return true;
  return /Router$/.test(name) || /router$/.test(name);
}

/** What a mount attaches: require("./routes/orders") -> "router=./routes/orders". */
function mountTargetName(node) {
  if (!node) return "";
  var source = requireSource(node);
  if (source) return "router=" + source;
  var name = argName(node);
  return name ? "router=" + name : "";
}

var REDIS_SOURCES = ["ioredis", "redis"];
var REDIS_METHODS = ["get", "set", "setex", "del", "expire", "exists", "incr", "decr", "hget", "hset", "hdel", "sadd", "smembers"];

/** True when a local name is a Redis client: the name itself, a redis import, or new Redis(). */
function isRedisClient(name, requireBindings, newBindings) {
  if (!name) return false;
  if (name === "redis") return true;
  if (REDIS_SOURCES.indexOf(requireBindings[name]) !== -1) return true;
  var ctor = newBindings[name];
  if (!ctor) return false;
  if (ctor === "Redis") return true;
  return REDIS_SOURCES.indexOf(requireBindings[ctor]) !== -1;
}

/** True when a local name is a Prisma client: the name itself, or new PrismaClient(). */
function isPrismaClient(name, requireBindings, newBindings) {
  if (!name) return false;
  if (name === "prisma") return true;
  var ctor = newBindings[name];
  if (!ctor) return false;
  if (ctor === "PrismaClient") return true;
  return requireBindings[ctor] === "@prisma/client";
}

var EXTERNAL_SOURCES = {
  "stripe": "stripe",
  "openai": "openai",
  "twilio": "twilio",
  "@sendgrid/mail": "sendgrid"
};

/** External service behind a module source, or null (aws/gcp SDKs by prefix). */
function externalServiceOf(source) {
  if (!source) return null;
  if (EXTERNAL_SOURCES[source]) return EXTERNAL_SOURCES[source];
  if (source.indexOf("@aws-sdk/") === 0) return "aws";
  if (source.indexOf("@google-cloud/") === 0) return "gcp";
  return null;
}

/** Merged bindings (ESM + CJS): local name -> module source. Shared with the system-map walker. */
function collectBindings(ast) {
  var bindings = collectImportBindings(ast);
  var req = collectRequireBindings(ast);
  Object.keys(req).forEach(function (k) { bindings[k] = req[k]; });
  return bindings;
}

function collectExports(ast, capabilities) {
  astWalk.simple(ast, {
    ExportNamedDeclaration: function (node) {
      if (node.declaration) {
        var decl = node.declaration;
        if (decl.type === "VariableDeclaration") {
          (decl.declarations || []).forEach(function (d) {
            if (d.id && d.id.type === "Identifier") capabilities.push({ kind: "export", name: d.id.name });
          });
        } else if (decl.id && decl.id.name) {
          capabilities.push({ kind: "export", name: decl.id.name });
        }
      }
      (node.specifiers || []).forEach(function (spec) {
        var name = spec.exported && (spec.exported.name || spec.exported.value);
        if (name) capabilities.push({ kind: "export", name: name });
      });
    },
    ExportDefaultDeclaration: function (node) {
      var name = "default";
      var decl = node.declaration;
      if (decl && decl.id && decl.id.name) name = decl.id.name;
      else if (decl && decl.type === "Identifier") name = decl.name;
      capabilities.push({ kind: "export", name: name });
    },
    AssignmentExpression: function (node) {
      var left = calleeName(node.left);
      if (left === "module.exports") capabilities.push({ kind: "module", name: "CommonJS", detail: "module.exports" });
      if (left.indexOf("exports.") === 0) capabilities.push({ kind: "export", name: left.slice("exports.".length) });
    }
  });
}

function collectComponents(ast, capabilities) {
  function maybe(name, node) {
    if (name && /^[A-Z]/.test(name) && hasJsx(node)) capabilities.push({ kind: "component", name: name });
  }
  astWalk.simple(ast, {
    FunctionDeclaration: function (node) {
      if (node.id && node.id.name) maybe(node.id.name, node.body);
    },
    VariableDeclarator: function (node) {
      if (!node.id || node.id.type !== "Identifier" || !node.init) return;
      if (node.init.type === "FunctionExpression" || node.init.type === "ArrowFunctionExpression") {
        maybe(node.id.name, node.init.body);
      }
    },
    ClassDeclaration: function (node) {
      if (!node.id || !node.superClass) return;
      var base = calleeName(node.superClass);
      if (base === "React.Component" || base === "Component") capabilities.push({ kind: "component", name: node.id.name });
    }
  });
}

/**
 * Extract behaviour facts from a parsed JS/TS program.
 * @param {Object} ast - ESTree Program produced by parseJs
 * @param {{ resolveImport?: function(string): (number|null), filePath?: string }} options
 *  - filePath is the repo-relative path; it is what lets framework route
 *  detection (Next.js page/route files) fire.
 * @returns {{ capabilities: Array, renders: Array<{ name: string, targetId: number, line: number }> }}
 */
function collect(ast, options) {
  options = options || {};
  var resolveImport = options.resolveImport || function () { return null; };
  var capabilities = [];
  var renders = [];
  var importBindings = collectImportBindings(ast);
  var requireBindings = collectRequireBindings(ast);
  var newBindings = collectNewBindings(ast);
  // ESM and CJS bindings answer the same question ("where did this name come from?").
  var allBindings = {};
  Object.keys(importBindings).forEach(function (k) { allBindings[k] = importBindings[k]; });
  Object.keys(requireBindings).forEach(function (k) { allBindings[k] = requireBindings[k]; });

  astWalk.ancestor(ast, {
    CallExpression: function (node) {
      var callee = calleeName(node.callee);
      if (!callee) return;
      var args = node.arguments || [];
      var last = callee.split(".").pop();
      var line = lineOf(node);

      if (callee === "alert" || callee === "confirm" || callee === "prompt") {
        capabilities.push({ kind: "dialog", name: callee, detail: stringLiteral(args[0]), line: line });
        return;
      }

      if (callee === "fetch" || callee === "navigator.sendBeacon") {
        var method = "GET";
        var methodNode = objectProperty(args[1], "method");
        if (methodNode) method = stringLiteral(methodNode).toUpperCase() || method;
        capabilities.push({ kind: "network", name: method, detail: urlPattern(args[0]), line: line });
        return;
      }

      if (callee === "axios" || /^axios\./.test(callee)) {
        var axiosMethod = last === "axios" ? "GET" : last.toUpperCase();
        capabilities.push({ kind: "network", name: axiosMethod, detail: urlPattern(args[0]), line: line });
        return;
      }

      if (/^\$\.(ajax|get|post|getJSON|getScript)$/.test(callee)) {
        var jqMethod = last === "ajax" ? "GET" : last.replace(/^get/, "GET ").toUpperCase();
        capabilities.push({ kind: "network", name: jqMethod.split(" ")[0], detail: urlPattern(args[0]), line: line });
        return;
      }

      if (/\.addEventListener$/.test(callee)) {
        capabilities.push({ kind: "event", name: stringLiteral(args[0]), detail: describe(node.callee.object), line: line });
        return;
      }

      if (callee === "element.on" || /\.on$/.test(callee)) {
        var event = stringLiteral(args[0]);
        if (event) capabilities.push({ kind: "event", name: event, detail: describe(node.callee.object), line: line });
        return;
      }

      if (/^(localStorage|sessionStorage)\./.test(callee)) {
        var root = callee.split(".")[0];
        capabilities.push({ kind: "storage", name: root + "." + last, detail: stringLiteral(args[0]), line: line });
        return;
      }

      if (/^(setTimeout|setInterval|requestAnimationFrame|clearTimeout|clearInterval|cancelAnimationFrame)$/.test(callee)) {
        var delay = numberLiteral(args[1]);
        capabilities.push({ kind: "timer", name: callee, detail: delay !== null ? delay + "ms" : "", line: line });
        return;
      }

      if (/^document\.(querySelector|querySelectorAll|getElementById|getElementsByClassName|getElementsByTagName|createElement)$/.test(callee)) {
        capabilities.push({ kind: "dom", name: last, detail: stringLiteral(args[0]), line: line });
        return;
      }

      if (callee === "window.open" || callee === "location.assign" || callee === "location.replace") {
        capabilities.push({ kind: "navigation", name: last, detail: stringLiteral(args[0] || args[1]), line: line });
        return;
      }

      if (callee === "XMLHttpRequest.open") {
        capabilities.push({ kind: "network", name: stringLiteral(args[0]).toUpperCase() || "GET", detail: urlPattern(args[1]), line: line });
        return;
      }

      // Express/Fastify/Hono-style route registration: app.get("/users", handler).
      // Handler + middleware are recorded so the system map can follow the call chain;
      // mounts (app.use("/api", router)) are a separate kind — the map joins them to
      // the router's own routes to get the full path.
      if (/^(get|post|put|patch|delete|all|use)$/.test(last) && stringLiteral(args[0]).charAt(0) === "/") {
        var routeObject = callee.split(".").slice(0, -1).join(".");
        if (!isRouteObject(routeObject)) return;
        var routePath = stringLiteral(args[0]);
        if (last === "use") {
          capabilities.push({ kind: "mount", name: routePath, detail: mountTargetName(args[1]), line: line });
          return;
        }
        var handlerName = argName(args[args.length - 1]);
        var middlewareNames = args.slice(1, -1).map(argName).filter(Boolean).join(",");
        var routeDetail = "handler=" + handlerName + (middlewareNames ? "; middleware=" + middlewareNames : "");
        capabilities.push({ kind: "route", name: last.toUpperCase() + " " + routePath, detail: routeDetail, line: line });
        return;
      }

      // Redis: redis.get("order:{id}"), redis.set(key, value, "EX", 300), redis.del(key).
      // The key pattern and TTL are what the cache map is built from.
      var cacheRoot = callee.split(".")[0];
      if (isRedisClient(cacheRoot, allBindings, newBindings) && REDIS_METHODS.indexOf(last) !== -1) {
        var cacheOp = (last === "get" || last === "hget") ? "read"
          : (last === "del" || last === "hdel") ? "invalidate"
          : (last === "set" || last === "setex" || last === "hset" || last === "sadd") ? "write" : last;
        var cacheTtl = null;
        if (last === "setex") cacheTtl = numberLiteral(args[1]);
        else if (last === "set" && stringLiteral(args[2]).toUpperCase() === "EX") cacheTtl = numberLiteral(args[3]);
        var cacheDetail = "op=" + cacheOp + (cacheTtl !== null ? "; ttl=" + cacheTtl : "");
        capabilities.push({ kind: "cache", name: urlPattern(args[0]) || last, detail: cacheDetail, line: line });
        return;
      }

      // Prisma: prisma.order.findUnique / prisma.user.count — model ops on the client.
      var dbMatch = /^([A-Za-z_$][\w$]*)\.([A-Za-z_][\w$]*)\.(findUnique|findMany|findFirst|create|update|upsert|delete|deleteMany|updateMany|count|aggregate|groupBy)$/.exec(callee);
      if (dbMatch && isPrismaClient(dbMatch[1], allBindings, newBindings)) {
        capabilities.push({ kind: "db", name: callee, detail: "model=" + dbMatch[2], line: line });
        return;
      }

      // External services: stripe.paymentIntents.retrieve, s3.putObject, openai.chat...
      var extRoot = callee.split(".")[0];
      var extService = externalServiceOf(allBindings[extRoot]) || externalServiceOf(allBindings[newBindings[extRoot]]);
      if (extService) {
        capabilities.push({ kind: "external", name: callee, detail: extService, line: line });
        return;
      }

      if (/^use[A-Z]/.test(last)) {
        capabilities.push({ kind: "hook", name: last, line: line });
      }
    },

    NewExpression: function (node) {
      var name = calleeName(node.callee);
      var line = lineOf(node);
      if (name === "WebSocket" || name === "EventSource") {
        capabilities.push({ kind: "network", name: name, detail: stringLiteral(node.arguments && node.arguments[0]), line: line });
      }
    },

    MemberExpression: function (node) {
      var name = calleeName(node);
      if (/^process\.env\.[A-Za-z_][A-Za-z0-9_]*$/.test(name)) {
        capabilities.push({ kind: "env", name: name.slice("process.env.".length), line: lineOf(node) });
      }
    },

    AssignmentExpression: function (node) {
      var left = calleeName(node.left);
      if (left === "location.href" || left === "window.location" || left === "document.location") {
        capabilities.push({ kind: "navigation", name: "location", detail: stringLiteral(node.right), line: lineOf(node) });
      }
      if (left === "document.cookie") {
        capabilities.push({ kind: "storage", name: "cookie", detail: "document.cookie", line: lineOf(node) });
      }
    },

    JSXOpeningElement: function (node) {
      var name = "";
      var target = node.name;
      if (target && target.type === "JSXIdentifier") name = target.name;
      else if (target && target.type === "JSXMemberExpression") name = calleeName(target);
      if (!name || !/^[A-Z]/.test(name)) return;
      var source = importBindings[name];
      var targetId = source ? resolveImport(source) : null;
      if (targetId !== null && targetId !== undefined) {
        renders.push({ name: name, targetId: targetId, line: lineOf(node) });
      }
      capabilities.push({ kind: "render", name: name, detail: source || "local", line: lineOf(node) });
    }
  });

  collectExports(ast, capabilities);
  collectComponents(ast, capabilities);
  collectFrameworkRoutes(ast, options.filePath, capabilities);

  return { capabilities: capabilities, renders: renders };
}

/**
 * Next.js file-based routing, from the file path + AST.
 * App Router:
 * - `app/.../route.ts` with an exported GET/POST/... becomes a `route`
 *   capability, so the system map builds a flow for it exactly like an
 *   Express `app.get(...)` — the exported function is the handler.
 * - `app/.../page.tsx` becomes a `framework-route` capability: pages are
 *   server components by default, `"use client"` makes them client ones.
 * Pages Router:
 * - `pages/api/*.js` becomes a `route` capability per method the handler
 *   dispatches on (`req.method === "GET"`), or one `ALL` route when it
 *   serves every method the same way. The handler is the default export.
 * - `pages/*.js` becomes a `framework-route` capability, server by default,
 *   with the data fetchers (`getServerSideProps` / `getStaticProps` /
 *   `getStaticPaths`) recorded in the detail.
 * Any file whose directive prologue says `"use client"` / `"use server"`
 * gets a `boundary` capability: that is the server/client boundary.
 */
function collectFrameworkRoutes(ast, filePath, capabilities) {
  var boundary = frameworkRoutes.boundaryOf(ast);
  if (boundary) {
    capabilities.push({ kind: "boundary", name: boundary, detail: "framework=next", line: 1 });
  }
  var appFw = frameworkRoutes.appRouteFromFile(filePath || "");
  var fw = appFw || frameworkRoutes.pagesRouteFromFile(filePath || "");
  if (!fw) return;
  if (fw.kind === "route") {
    if (appFw) {
      frameworkRoutes.exportedRouteHandlers(ast).forEach(function (handler) {
        capabilities.push({
          kind: "route",
          name: handler.name + " " + fw.routePath,
          detail: "handler=" + handler.name,
          line: handler.line || 1
        });
      });
      return;
    }
    // Pages Router API route: the default export is the handler. One route
    // per method it dispatches on; a single ALL route when it does not
    // dispatch at all. The flow walker resolves "default" to that export.
    var methods = frameworkRoutes.pagesApiMethods(ast);
    if (!methods.length) methods = ["ALL"];
    var defaultFn = frameworkRoutes.defaultExportFunction(ast);
    var line = (defaultFn && defaultFn.loc && defaultFn.loc.start) ? defaultFn.loc.start.line : 1;
    methods.forEach(function (method) {
      capabilities.push({
        kind: "route",
        name: method + " " + fw.routePath,
        detail: "handler=default",
        line: line
      });
    });
    return;
  }
  var detail = "framework=next; boundary=" + (boundary || "server");
  var fetchers = frameworkRoutes.exportedDataFetchers(ast);
  if (fetchers.length) detail += "; data=" + fetchers.join(",");
  capabilities.push({
    kind: "framework-route",
    name: "GET " + fw.routePath,
    detail: detail,
    line: 1
  });
}

module.exports = {
  collect: collect,
  collectBindings: collectBindings,
  collectNewBindings: collectNewBindings,
  calleeName: calleeName,
  stringLiteral: stringLiteral,
  urlPattern: urlPattern,
  isRedisClient: isRedisClient,
  isPrismaClient: isPrismaClient,
  externalServiceOf: externalServiceOf
};
