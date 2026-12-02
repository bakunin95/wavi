"use strict";
// Leaf module: the cache map — one row per Redis key pattern, with the risks the
// static graph can prove. A key is stale when a flow mutates its tables (update /
// upsert / delete) without deleting the key; creating a new row cannot stale a
// per-id key, so create does not count.
var fs = require("fs");
var path = require("path");
var parseJs = require("../parseJs");
var routeFlows = require("./routeFlows");

var WRITE_OPS = ["create", "update", "upsert", "delete", "deleteMany", "updateMany"];
var MUTATE_OPS = ["update", "upsert", "delete", "deleteMany", "updateMany"];

function detailValue(detail, key) {
  var m = new RegExp("(?:^|;\\s*)" + key + "=([^;]*)").exec(detail || "");
  return m ? m[1] : null;
}

function flattenSteps(steps, out, fnStack) {
  out = out || [];
  fnStack = fnStack || [];
  steps.forEach(function (s) {
    var stack = fnStack;
    if (s.kind === "call") stack = fnStack.concat([s.fn]);
    out.push({ step: s, fn: stack[stack.length - 1] || null });
    if (s.children) flattenSteps(s.children, out, stack);
  });
  return out;
}

/** Name of the top-level function containing a line, via a fresh parse of the file. */
function enclosingFunctionName(rootFolder, rel, line) {
  try {
    var code = fs.readFileSync(path.join(rootFolder, rel), "utf8");
    var ast = parseJs.parseProgram(code, rel, { locations: true });
    return routeFlows.enclosingFunction(ast, line);
  } catch (e) {
    return null;
  }
}

/**
 * @param {{ graph: { nodes: Array }, flows: Array, rootFolder: string }} input
 * @returns {{ keys: Array<{ key, ttl, tables, reads, writes, invalidatedBy, risks }> }}
 * Each of reads/writes/invalidatedBy: [{ file, fn, line }].
 */
function buildCacheMap(input) {
  var graph = input.graph || { nodes: [] };
  var flows = input.flows || [];
  var rootFolder = input.rootFolder;

  var byKey = {};
  function entry(key) {
    if (!byKey[key]) byKey[key] = { key: key, ttl: null, tables: [], reads: [], writes: [], invalidatedBy: [], risks: [] };
    return byKey[key];
  }
  function add(list, item) {
    if (!list.some(function (e) { return e.file === item.file && e.line === item.line && e.fn === item.fn; })) list.push(item);
  }

  // In-flow cache steps carry their enclosing function (handler or service call).
  flows.forEach(function (flow) {
    var flat = flattenSteps(flow.steps);
    flow.middleware.forEach(function (mw) {
      flattenSteps(mw.steps).forEach(function (item) { flat.push({ step: item.step, fn: mw.name }); });
    });
    flat.forEach(function (item) {
      var s = item.step;
      if (s.kind !== "cache" || !s.key) return;
      var e = entry(s.key);
      if (s.op === "read") add(e.reads, { file: s.file, fn: item.fn || flow.handler.name, line: s.line });
      else if (s.op === "write") {
        add(e.writes, { file: s.file, fn: item.fn || flow.handler.name, line: s.line });
        if (e.ttl === null && typeof s.ttl === "number") e.ttl = s.ttl;
      } else if (s.op === "invalidate") add(e.invalidatedBy, { file: s.file, fn: item.fn || flow.handler.name, line: s.line });
    });
    // Tables belong to a key only when the handler chain touches it. A key read
    // by auth middleware (session:{sid}) must not inherit the route's tables,
    // or every order mutation would look like a session staleness risk.
    var handlerKeys = {};
    flattenSteps(flow.steps).forEach(function (item) {
      if (item.step.kind === "cache" && item.step.key) handlerKeys[item.step.key] = true;
    });
    Object.keys(handlerKeys).forEach(function (key) {
      var e = entry(key);
      (flow.tables || []).forEach(function (t) { if (e.tables.indexOf(t) === -1) e.tables.push(t); });
    });
  });

  // Cache use outside any route flow (jobs, startup, middleware) still counts.
  (graph.nodes || []).forEach(function (node) {
    (node.capabilities || []).forEach(function (cap) {
      if (cap.kind !== "cache" || !cap.name) return;
      var op = detailValue(cap.detail, "op");
      var rel = node.path || node.file;
      var fn = enclosingFunctionName(rootFolder, rel, cap.line);
      var e = entry(cap.name);
      if (op === "read") add(e.reads, { file: rel, fn: fn, line: cap.line });
      else if (op === "write") {
        add(e.writes, { file: rel, fn: fn, line: cap.line });
        var ttl = detailValue(cap.detail, "ttl");
        if (e.ttl === null && ttl !== null) e.ttl = Number(ttl);
      } else if (op === "invalidate") add(e.invalidatedBy, { file: rel, fn: fn, line: cap.line });
    });
  });

  var keys = Object.keys(byKey).sort().map(function (k) { return byKey[k]; });

  keys.forEach(function (e) {
    if (e.writes.length && e.ttl === null) e.risks.push("No TTL — lives until invalidated");
    if (e.writes.length && !e.invalidatedBy.length) e.risks.push("Never invalidated");
    // A flow that mutates the key's tables without deleting the key serves stale data.
    flows.forEach(function (flow) {
      var flat = flattenSteps(flow.steps);
      var mutates = flat.some(function (item) {
        var s = item.step;
        return s.kind === "db" && MUTATE_OPS.indexOf(s.op) !== -1 &&
          (s.tables || []).some(function (t) { return e.tables.indexOf(t) !== -1; });
      });
      var invalidates = flat.some(function (item) {
        return item.step.kind === "cache" && item.step.op === "invalidate" && item.step.key === e.key;
      });
      if (mutates && !invalidates) {
        e.risks.push("Not invalidated on " + flow.method + " " + flow.fullPath + " — it mutates " +
          e.tables.join(", ") + " but never deletes " + e.key);
      }
    });
  });

  return { keys: keys };
}

module.exports = { buildCacheMap: buildCacheMap };
