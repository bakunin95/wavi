"use strict";
// Leaf module: builds request flows from the file graph.
// A flow starts at a route capability (method, path, handler, middleware), resolves the
// handler to a real function, then walks its calls: local service calls recurse, Prisma /
// Redis / external / network calls become steps from the capabilities already on the file.
// Everything is static and line-numbered; a step the walker could not resolve is still
// listed, and the flow is marked "likely" instead of "static".

var fs = require("fs");
var path = require("path");
var parseJs = require("../parseJs");
var astWalk = require("../astWalk");
var caps = require("../../parsers/javascript/capabilities");
var prismaSchema = require("./prismaSchema");
var viewsMod = require("./views");

var MAX_DEPTH = 3;
var STEP_KINDS = ["cache", "db", "external", "network"];

function parseDetail(detail) {
  var out = { handler: null, middleware: [] };
  String(detail || "").split(";").forEach(function (part) {
    var kv = part.trim().split("=");
    if (kv.length < 2) return;
    if (kv[0] === "handler") out.handler = kv[1] || null;
    if (kv[0] === "middleware") out.middleware = kv[1] ? kv[1].split(",") : [];
  });
  return out;
}

function lineOf(node) {
  return node && node.loc && node.loc.start ? node.loc.start.line : null;
}

function endLineOf(node) {
  return node && node.loc && node.loc.end ? node.loc.end.line : null;
}

function keyNameOf(keyNode) {
  if (!keyNode) return null;
  if (keyNode.type === "Identifier") return keyNode.name;
  if (keyNode.type === "Literal") return String(keyNode.value);
  return null;
}

/** Resolve a relative import/require source to a repo-relative file path, or null. */
function resolveModule(fromRel, source, rootFolder, graphPaths) {
  if (!source || source.charAt(0) !== ".") return null;
  var base = path.join(path.dirname(fromRel), source).replace(/\\/g, "/");
  var candidates = [base, base + ".js", base + ".ts", base + ".tsx", base + ".jsx", base + ".json",
    base + "/index.js", base + "/index.ts", base + "/index.tsx", base + "/index.jsx"];
  for (var i = 0; i < candidates.length; i++) {
    var rel = path.normalize(candidates[i]).replace(/\\/g, "/");
    if (graphPaths[rel]) return rel;
    if (fs.existsSync(path.join(rootFolder, rel))) return rel;
  }
  return null;
}

function joinPaths(prefix, routePath) {
  var full = (prefix || "") + "/" + String(routePath || "").replace(/^\/+/, "");
  full = full.replace(/\/{2,}/g, "/");
  if (full.length > 1 && full.slice(-1) === "/") full = full.slice(0, -1);
  return full || "/";
}

/** Route path pattern -> RegExp: /api/orders/:id matches /api/orders/12 and /api/orders/{id}. */
function pathPatternToRegExp(routePath) {
  var escaped = String(routePath).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  var pattern = escaped
    .replace(/:[A-Za-z_][A-Za-z0-9_]*/g, "[^/]+")
    .replace(/\\\{[A-Za-z_][A-Za-z0-9_]*\\\}/g, "[^/]+");
  return new RegExp("^" + pattern + "$");
}

/** Find a top-level function by name: declaration, variable, exports.x, module.exports = { x }. */
function findFunction(ast, name) {
  var found = null;
  function fromValue(value) {
    if (!value) return null;
    if (value.type === "FunctionExpression" || value.type === "ArrowFunctionExpression") return value;
    if (value.type === "Identifier" && value.name !== name) return findFunction(ast, value.name);
    return null;
  }
  astWalk.simple(ast, {
    FunctionDeclaration: function (node) {
      if (!found && node.id && node.id.name === name) found = node;
    },
    VariableDeclarator: function (node) {
      if (!found && node.id && node.id.type === "Identifier" && node.id.name === name) found = fromValue(node.init);
    },
    AssignmentExpression: function (node) {
      if (found) return;
      var left = caps.calleeName(node.left);
      if (left === "exports." + name || left === "module.exports." + name) found = fromValue(node.right);
      if (!found && left === "module.exports" && node.right && node.right.type === "ObjectExpression") {
        (node.right.properties || []).forEach(function (prop) {
          if (!prop || prop.type !== "Property") return;
          if (keyNameOf(prop.key) === name) found = fromValue(prop.value);
        });
      }
    }
  });
  return found;
}

/** Name of the top-level function whose body contains a line, or null. */
function enclosingFunction(ast, line) {
  if (!ast || !ast.body || typeof line !== "number") return null;
  var name = null;
  ast.body.forEach(function (stmt) {
    if (name) return;
    if (stmt.type === "FunctionDeclaration" && stmt.id && stmt.id.name) {
      if (line >= lineOf(stmt) && line <= endLineOf(stmt)) name = stmt.id.name;
    } else if (stmt.type === "VariableDeclaration") {
      (stmt.declarations || []).forEach(function (decl) {
        if (name || !decl.id || decl.id.type !== "Identifier") return;
        var init = decl.init;
        if (init && (init.type === "FunctionExpression" || init.type === "ArrowFunctionExpression")) {
          if (line >= lineOf(init) && line <= endLineOf(init)) name = decl.id.name;
        }
      });
    } else if (stmt.type === "ExpressionStatement" && stmt.expression && stmt.expression.type === "AssignmentExpression") {
      var left = caps.calleeName(stmt.expression.left);
      var value = stmt.expression.right;
      if (value && (value.type === "FunctionExpression" || value.type === "ArrowFunctionExpression")) {
        if (line >= lineOf(value) && line <= endLineOf(value)) {
          name = left.replace(/^exports\./, "").replace(/^module\.exports\./, "");
        }
      }
    }
  });
  return name;
}

/** CallExpressions inside a function body, not descending into nested named functions. */
function collectCalls(fnNode) {
  var calls = [];
  function visit(node) {
    if (!node || typeof node.type !== "string") return;
    if (node !== fnNode && node.type === "FunctionDeclaration") return;
    if (node.type === "CallExpression") calls.push(node);
    astWalk.childNodes(node).forEach(visit);
  }
  var body = fnNode.body;
  if (body) astWalk.childNodes(body).forEach(visit);
  return calls;
}

/** Find the CallExpression at a line whose callee is the given dotted name, or null. */
function findCallAtLine(ast, line, dotted) {
  var found = null;
  astWalk.simple(ast, {
    CallExpression: function (node) {
      if (!found && lineOf(node) === line && caps.calleeName(node.callee) === dotted) found = node;
    }
  });
  return found;
}

/** Keys of the `include: { ... }` object in a Prisma call's first argument, or []. */
function includeKeys(callNode) {
  var arg = callNode && callNode.arguments && callNode.arguments[0];
  if (!arg || arg.type !== "ObjectExpression") return [];
  var include = null;
  (arg.properties || []).forEach(function (prop) {
    if (prop && prop.type === "Property" && keyNameOf(prop.key) === "include") include = prop.value;
  });
  if (!include || include.type !== "ObjectExpression") return [];
  var keys = [];
  (include.properties || []).forEach(function (prop) {
    if (prop && prop.type === "Property") {
      var key = keyNameOf(prop.key);
      if (key) keys.push(key);
    }
  });
  return keys;
}

function detailValue(detail, key) {
  var m = new RegExp("(?:^|;\\s*)" + key + "=([^;]*)").exec(detail || "");
  return m ? m[1] : null;
}

/** A string literal, or a template literal with no ${} — the same rule the route detector uses. */
function stringValue(node) {
  if (!node) return null;
  if (node.type === "Literal" && typeof node.value === "string") return node.value;
  if (node.type === "TemplateLiteral" && (!node.expressions || node.expressions.length === 0)) {
    return (node.quasis || []).map(function (q) { return q.value.cooked; }).join("");
  }
  return null;
}

/**
 * Build request flows for a repo.
 * @param {{ rootFolder: string, graph: { nodes: Array, edges: Array }, schema: { models: Array } }} input
 * @returns {{ flows: Array, mounts: Array, unrouted: Array }}
 */
function buildFlows(input) {
  var rootFolder = input.rootFolder;
  var graph = input.graph || { nodes: [], edges: [] };
  var schema = input.schema || { models: [] };

  // One file can hold several graph nodes — the file record plus member
  // classes/types — and the last node used to win, silently dropping the
  // other nodes' capabilities (routes included: a file whose member node
  // sorted after its file node mapped 0 routes though the graph held them).
  // Merge every node's capabilities for a path, deduped, so no node shadows
  // another. Consumers below only read .capabilities off the index.
  function capKey(cap) {
    return [cap.kind, cap.name, cap.detail || "", cap.line].join("|");
  }
  var fileIndex = {};
  var graphPaths = {};
  (graph.nodes || []).forEach(function (node) {
    var rel = node.path || node.file;
    if (!rel) return;
    graphPaths[rel] = true;
    if (!fileIndex[rel]) fileIndex[rel] = { path: rel, capabilities: [] };
    var seen = {};
    fileIndex[rel].capabilities.forEach(function (c) { seen[capKey(c)] = true; });
    (node.capabilities || []).forEach(function (c) {
      if (!seen[capKey(c)]) {
        seen[capKey(c)] = true;
        fileIndex[rel].capabilities.push(c);
      }
    });
  });

  var astCache = {};
  function astFor(rel) {
    if (astCache[rel] === undefined) {
      try {
        var code = fs.readFileSync(path.join(rootFolder, rel), "utf8");
        astCache[rel] = parseJs.parseProgram(code, rel, { locations: true });
      } catch (e) {
        astCache[rel] = null;
      }
    }
    return astCache[rel];
  }

  var bindingsCache = {};
  function bindingsFor(rel) {
    if (!bindingsCache[rel]) {
      var ast = astFor(rel);
      bindingsCache[rel] = ast ? caps.collectBindings(ast) : {};
    }
    return bindingsCache[rel];
  }

  var newBindingsCache = {};
  function newBindingsFor(rel) {
    if (!newBindingsCache[rel]) {
      var ast = astFor(rel);
      newBindingsCache[rel] = ast ? caps.collectNewBindings(ast) : {};
    }
    return newBindingsCache[rel];
  }

  function resolveLocal(fromRel, localName) {
    var source = bindingsFor(fromRel)[localName];
    if (!source) return null;
    return resolveModule(fromRel, source, rootFolder, graphPaths);
  }

  // Mounts: prefix -> router file. A router file's routes get the prefix.
  var mounts = [];
  var prefixByRouterFile = {};
  Object.keys(fileIndex).forEach(function (rel) {
    (fileIndex[rel].capabilities || []).forEach(function (cap) {
      if (cap.kind !== "mount") return;
      var target = detailValue(cap.detail, "router");
      var routerFile = null;
      if (target) {
        routerFile = target.charAt(0) === "." ? resolveModule(rel, target, rootFolder, graphPaths) : resolveLocal(rel, target);
      }
      mounts.push({ prefix: cap.name, router: target, routerFile: routerFile, file: rel, line: cap.line });
      if (routerFile) prefixByRouterFile[routerFile] = cap.name;
    });
  });

  function tableForModel(modelName) {
    var model = prismaSchema.modelForAccessor(schema.models, modelName);
    return model ? model.table : modelName;
  }

  function tablesForDbStep(step) {
    var tables = [tableForModel(step.model)];
    // include: { items: true } pulls the related table into the flow too.
    var ast = astFor(step.file);
    if (ast) {
      var call = findCallAtLine(ast, step.line, step.name);
      if (call) {
        includeKeys(call).forEach(function (key) {
          var model = prismaSchema.modelForAccessor(schema.models, step.model);
          if (!model) return;
          var field = (model.fields || []).filter(function (f) { return f.name === key; })[0];
          if (field) {
            var target = prismaSchema.modelForAccessor(schema.models, field.type);
            if (target) tables.push(target.table);
          }
        });
      }
    }
    return tables.filter(function (t, i, arr) { return arr.indexOf(t) === i; });
  }

  // Walk one function into steps. Service calls recurse; capability call sites
  // (cache/db/external/network) inside the function's line range become steps.
  function walkFunction(rel, fnNode, fnName, depth, visited, state) {
    var start = lineOf(fnNode);
    var end = endLineOf(fnNode);
    var steps = [];
    if (start === null || end === null) return steps;
    var node = fileIndex[rel];
    (node && node.capabilities || []).forEach(function (cap) {
      if (STEP_KINDS.indexOf(cap.kind) === -1) return;
      if (typeof cap.line !== "number" || cap.line < start || cap.line > end) return;
      var step = { kind: cap.kind, name: cap.name, detail: cap.detail || "", file: rel, line: cap.line };
      if (cap.kind === "db") {
        step.model = detailValue(cap.detail, "model");
        step.op = (cap.name.split(".").pop() || "");
        step.tables = step.model ? tablesForDbStep(step) : [];
      }
      if (cap.kind === "cache") {
        step.op = detailValue(cap.detail, "op");
        var ttl = detailValue(cap.detail, "ttl");
        step.ttl = ttl === null ? null : Number(ttl);
        step.key = cap.name;
      }
      if (cap.kind === "external") step.service = cap.detail || "";
      steps.push(step);
    });

    collectCalls(fnNode).forEach(function (call) {
      var dotted = caps.calleeName(call.callee);
      var parts = dotted.split(".");
      var root = parts[0];
      var line = lineOf(call);
      // res.json / res.status(201).json: the response step. Checked before the
      // promise-chain skip below — res.status(201) is itself a call expression.
      if (root === "res" && (parts[parts.length - 1] === "json" || parts[parts.length - 1] === "send")) {
        steps.push({ kind: "response", name: dotted, file: rel, line: line });
        return;
      }
      // res.render('home', { title }) / response.status(404).render('404', ...):
      // the server-rendered view is the response. The response object is
      // rarely named `res` — `response`, `reply` — so any `.render(string)`
      // call inside a handler counts; the view name resolves to a template
      // file under a views/ dir, or stays null when no template exists.
      // Checked before the promise-chain skip: status(404).render is a chain.
      if (parts[parts.length - 1] === "render") {
        var viewName = stringValue(call.arguments && call.arguments[0]);
        var locals = null;
        var localsArg = call.arguments && call.arguments[1];
        if (localsArg && localsArg.type === "ObjectExpression") {
          locals = [];
          var hasSpread = false;
          (localsArg.properties || []).forEach(function (prop) {
            if (!prop || prop.type !== "Property") { hasSpread = true; return; }
            var key = keyNameOf(prop.key);
            if (key) locals.push(key);
          });
          // { title, ...data } — the spread may carry any local, so the
          // locals are unknown, not just the listed keys.
          if (hasSpread) locals = null;
        }
        var renderStep = { kind: "response", name: dotted, file: rel, line: line, view: viewName, locals: locals };
        if (viewName) {
          renderStep.viewFile = viewsMod.resolveViewName(viewName, rootFolder);
        } else {
          state.likely = true; // dynamic view name — the template is unknown
        }
        steps.push(renderStep);
        return;
      }
      // Promise-chain wrapper (x().then(...)): the inner call is visited on its own.
      if (call.callee && call.callee.type === "MemberExpression" &&
          call.callee.object && call.callee.object.type === "CallExpression") return;
      // Prisma / Redis calls are capability steps already (line-range pass above), not service calls.
      var bindings = bindingsFor(rel);
      var news = newBindingsFor(rel);
      if (caps.isPrismaClient(root, bindings, news) || caps.isRedisClient(root, bindings, news)) return;
      if (parts.length < 2) return;
      var targetFile = resolveLocal(rel, root);
      if (!targetFile) return;
      var fn = parts.slice(1).join(".");
      var child = { kind: "call", name: dotted, file: targetFile, fn: fn, line: line, children: [] };
      var key = targetFile + "#" + fn;
      if (depth < MAX_DEPTH && !visited[key]) {
        var targetAst = astFor(targetFile);
        var targetFn = targetAst ? findFunction(targetAst, fn) : null;
        if (targetFn) {
          visited[key] = true;
          child.children = walkFunction(targetFile, targetFn, fn, depth + 1, visited, state);
          child.found = true;
        } else {
          state.likely = true;
        }
      }
      steps.push(child);
    });

    steps.sort(function (a, b) { return (a.line || 0) - (b.line || 0); });
    // Identical leaf steps (same call, twice — e.g. res.json in both the try and
    // the catch) read as if the handler did it twice. Keep the first; a step with
    // children is never a duplicate, it is a call with its own subtree.
    var seen = {};
    steps = steps.filter(function (s) {
      if (s.children) return true;
      var key = [s.kind, s.name, s.key, s.op, (s.tables || []).join(","), s.detail || "", s.view || ""].join("|");
      if (seen[key]) return false;
      seen[key] = true;
      return true;
    });
    return steps;
  }

  function flattenSteps(steps, out) {
    out = out || [];
    steps.forEach(function (s) {
      out.push(s);
      if (s.children) flattenSteps(s.children, out);
    });
    return out;
  }

  var flows = [];
  Object.keys(fileIndex).forEach(function (rel) {
    (fileIndex[rel].capabilities || []).forEach(function (cap) {
      if (cap.kind !== "route") return;
      var parsed = parseDetail(cap.detail);
      var method = cap.name.split(" ")[0];
      var routePath = cap.name.slice(method.length + 1);
      var prefix = prefixByRouterFile[rel] || "";
      var state = { likely: false };
      var visited = {};
      var flow = {
        method: method,
        path: routePath,
        fullPath: joinPaths(prefix, routePath),
        file: rel,
        line: cap.line,
        middleware: [],
        handler: { name: parsed.handler, file: null, line: null, found: false },
        steps: [],
        confidence: "static"
      };

      parsed.middleware.forEach(function (mwName) {
        var mwRoot = mwName.split(".")[0];
        var mwFile = resolveLocal(rel, mwRoot);
        var mw = { name: mwName, file: mwFile, line: null, steps: [] };
        if (mwFile) {
          var mwAst = astFor(mwFile);
          var mwFn = mwAst ? findFunction(mwAst, mwName.split(".").pop()) : null;
          if (mwFn) {
            mw.line = lineOf(mwFn);
            mw.steps = walkFunction(mwFile, mwFn, mwName, 1, visited, state);
          } else {
            state.likely = true;
          }
        } else {
          state.likely = true;
        }
        flow.middleware.push(mw);
      });

      if (parsed.handler && parsed.handler !== "inline") {
        var handlerRoot = parsed.handler.split(".")[0];
        var handlerFnName = parsed.handler.split(".").pop();
        var handlerFile = resolveLocal(rel, handlerRoot);
        if (!handlerFile && parsed.handler.indexOf(".") === -1) {
          // Bare handler name: the function lives in the route file itself.
          handlerFile = rel;
        }
        if (handlerFile) {
          var handlerAst = astFor(handlerFile);
          var handlerFn = handlerAst ? findFunction(handlerAst, handlerFnName) : null;
          if (handlerFn) {
            flow.handler = { name: parsed.handler, file: handlerFile, line: lineOf(handlerFn), found: true };
            flow.steps = walkFunction(handlerFile, handlerFn, handlerFnName, 1, visited, state);
          } else {
            state.likely = true;
          }
        } else {
          state.likely = true;
        }
      } else if (parsed.handler === "inline") {
        var routeAst = astFor(rel);
        var inlineFn = null;
        if (routeAst) {
          astWalk.simple(routeAst, {
            CallExpression: function (callNode) {
              if (inlineFn || lineOf(callNode) !== cap.line) return;
              var lastArg = callNode.arguments && callNode.arguments[callNode.arguments.length - 1];
              if (lastArg && (lastArg.type === "FunctionExpression" || lastArg.type === "ArrowFunctionExpression")) inlineFn = lastArg;
            }
          });
        }
        if (inlineFn) {
          flow.handler = { name: "inline", file: rel, line: lineOf(inlineFn), found: true };
          flow.steps = walkFunction(rel, inlineFn, "inline", 1, visited, state);
        } else {
          state.likely = true;
        }
      } else {
        state.likely = true;
      }

      var flat = flattenSteps(flow.steps);
      flow.middleware.forEach(function (mw) { flat = flat.concat(flattenSteps(mw.steps)); });
      flow.tables = [];
      flow.cacheKeys = [];
      flow.externals = [];
      flow.views = [];
      flat.forEach(function (s) {
        if (s.kind === "db" && s.tables) s.tables.forEach(function (t) { if (flow.tables.indexOf(t) === -1) flow.tables.push(t); });
        if (s.kind === "cache" && s.key && flow.cacheKeys.indexOf(s.key) === -1) flow.cacheKeys.push(s.key);
        if (s.kind === "external" && s.service && flow.externals.indexOf(s.service) === -1) flow.externals.push(s.service);
        if (s.kind === "response" && s.view && flow.views.indexOf(s.view) === -1) flow.views.push(s.view);
      });
      flow.confidence = state.likely ? "likely" : "static";
      flows.push(flow);
    });
  });

  flows.sort(function (a, b) {
    return (a.fullPath < b.fullPath ? -1 : a.fullPath > b.fullPath ? 1 : 0) ||
      ((a.method || "") < (b.method || "") ? -1 : (a.method || "") > (b.method || "") ? 1 : 0);
  });

  // Rendered by: pages whose fetch URL matches a route's full path.
  flows.forEach(function (flow) {
    var re = pathPatternToRegExp(flow.fullPath);
    flow.renderedBy = [];
    Object.keys(fileIndex).forEach(function (rel) {
      (fileIndex[rel].capabilities || []).forEach(function (cap) {
        if (cap.kind !== "network" || !cap.detail) return;
        if (cap.name !== flow.method) return; // a GET fetch renders the GET route, not the POST one
        if (re.test(cap.detail)) {
          var component = (fileIndex[rel].capabilities || []).filter(function (c) { return c.kind === "component"; })[0];
          flow.renderedBy.push({ file: rel, component: component ? component.name : null, url: cap.detail, line: cap.line });
        }
      });
    });
  });

  // Invalidated by: for each cache key a flow touches, the functions that delete it.
  var invalidatorsByKey = {};
  Object.keys(fileIndex).forEach(function (rel) {
    (fileIndex[rel].capabilities || []).forEach(function (cap) {
      if (cap.kind !== "cache" || detailValue(cap.detail, "op") !== "invalidate") return;
      var ast = astFor(rel);
      var fn = ast ? enclosingFunction(ast, cap.line) : null;
      var entry = { key: cap.name, file: rel, fn: fn, line: cap.line };
      if (!invalidatorsByKey[cap.name]) invalidatorsByKey[cap.name] = [];
      invalidatorsByKey[cap.name].push(entry);
    });
  });
  flows.forEach(function (flow) {
    flow.invalidatedBy = [];
    flow.cacheKeys.forEach(function (key) {
      (invalidatorsByKey[key] || []).forEach(function (inv) {
        flow.invalidatedBy.push({ key: key, by: inv.fn, file: inv.file, line: inv.line });
      });
    });
  });

  return { flows: flows, mounts: mounts };
}

module.exports = { buildFlows: buildFlows, parseDetail: parseDetail, joinPaths: joinPaths, pathPatternToRegExp: pathPatternToRegExp, enclosingFunction: enclosingFunction };
