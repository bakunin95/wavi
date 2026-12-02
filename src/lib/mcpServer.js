"use strict";
// MCP server over wavi-graph.json — the machine-readable half of the guardrail.
//
// An agent (or a human driving one) asks the graph instead of re-reading the
// whole codebase: what does this file do, who depends on it, what routes
// exist, what breaks if I change this, do my changes break the rules. Every
// answer comes from the deterministic, offline graph — nothing is generated,
// nothing is guessed, nothing leaves the machine.
//
// Protocol: MCP over newline-delimited JSON-RPC 2.0 (the stdio transport).
// This module is transport-agnostic: createMcpServer() builds a server from
// a graph file (or an already-loaded graph), handleMessage() answers one
// JSON-RPC message. src/lib/mcpStdio.js wires it to stdin/stdout;
// `wavi mcp` is the CLI entry point. No new dependencies: plain Node.

var graphDiff = require("./graphDiff");
var rulesLib = require("./rules");
var edgeLabel = require("./architectureView").edgeLabel;
var pkg = require("../../package.json");

var PROTOCOL_VERSION = "2025-06-18";
var SUPPORTED_PROTOCOLS = ["2025-06-18", "2025-03-26", "2024-11-05"];

var TOOLS = [
  {
    name: "get_file_context",
    description: "What a file does and how it connects: its capabilities (network, storage, routes, events...), the members it defines, what it references and what references it. Give a repo-relative path (src/db.js) or a stable id (file:src/db.js).",
    inputSchema: {
      type: "object",
      properties: { file: { type: "string", description: "Repo-relative path of the file, or its stable id (file:<path>)." } },
      required: ["file"]
    }
  },
  {
    name: "get_dependents",
    description: "Which files depend on this file (directly, and transitively by default). Use before changing a file to see its blast radius from the other side.",
    inputSchema: {
      type: "object",
      properties: {
        file: { type: "string", description: "Repo-relative path of the file, or its stable id." },
        transitive: { type: "boolean", description: "Follow the chain (default true). False returns direct dependents only.", default: true }
      },
      required: ["file"]
    }
  },
  {
    name: "get_routes",
    description: "Every route the code defines (Express/Fastify-style app.get/post/... calls): method, path, file, handler. Pass file to limit the answer to one file.",
    inputSchema: {
      type: "object",
      properties: { file: { type: "string", description: "Optional: only routes defined in this file." } },
      required: []
    }
  },
  {
    name: "get_impact",
    description: "What changes if this file changes: its direct and transitive dependents, what it itself depends on, and the routes it defines. The blast radius of an edit.",
    inputSchema: {
      type: "object",
      properties: { file: { type: "string", description: "Repo-relative path of the file, or its stable id." } },
      required: ["file"]
    }
  },
  {
    name: "check_rules",
    description: "Check this codebase's graph against architecture rules (forbid / noCycles / maxFanOut, see docs/DIFF_AND_RULES.md). Give the rules inline as `rules`, or a path as `rulesPath`; same for the baseline (`baseline` / `baselinePath`).",
    inputSchema: {
      type: "object",
      properties: {
        rules: { type: "object", description: "Rules object, same shape as a wavi-rules.json file." },
        rulesPath: { type: "string", description: "Path to a wavi-rules.json file (relative to the working directory)." },
        baseline: { type: ["array", "object"], description: "Waived violation ids, or { \"waived\": [...] }." },
        baselinePath: { type: "string", description: "Path to a baseline file." }
      },
      required: []
    }
  }
];

function toolResult(data) {
  return {
    content: [{ type: "text", text: JSON.stringify(data, null, 2) }],
    structuredContent: data
  };
}

function toolError(message) {
  return {
    content: [{ type: "text", text: message }],
    isError: true,
    structuredContent: { error: message }
  };
}

/** Build a server from a wavi-graph.json path, or from an already-loaded graph. */
function createMcpServer(graphPathOrGraph, options) {
  var opts = options || {};
  var graph;
  var graphPath = null;
  if (typeof graphPathOrGraph === "string") {
    graphPath = graphPathOrGraph;
    graph = graphDiff.loadGraph(graphPath);
  } else if (graphPathOrGraph && graphPathOrGraph.nodes && graphPathOrGraph.edges) {
    graph = graphPathOrGraph;
    graphPath = opts.graphPath || null;
  } else {
    throw new Error("wavi mcp: need a wavi-graph.json path or a loaded graph");
  }
  var fileNodes = {};
  var memberNodes = [];
  Object.keys(graph.nodes).forEach(function (id) {
    var node = graph.nodes[id];
    if (node.isGlobal) fileNodes[node.path] = node;
    else memberNodes.push(node);
  });
  var edges = rulesLib.fileEdges(graph);
  var outgoing = {};
  var incoming = {};
  edges.forEach(function (e) {
    if (!outgoing[e.from]) outgoing[e.from] = [];
    outgoing[e.from].push(e);
    if (!incoming[e.to]) incoming[e.to] = [];
    incoming[e.to].push(e);
  });
  return {
    graph: graph,
    graphPath: graphPath,
    fileNodes: fileNodes,
    memberNodes: memberNodes,
    fileEdges: edges,
    outgoing: outgoing,
    incoming: incoming
  };
}

function fileCount(server) {
  return Object.keys(server.fileNodes).length;
}

function normalizeFileArg(arg) {
  if (typeof arg !== "string") return "";
  var p = arg.trim().replace(/\\/g, "/");
  if (p.indexOf("file:") === 0) p = p.slice("file:".length);
  if (p.indexOf("./") === 0) p = p.slice(2);
  return p;
}

/** Resolve a file argument to a file node. Returns { node } or { error, suggestions }. */
function resolveFile(server, arg) {
  var p = normalizeFileArg(arg);
  if (!p) return { error: "get_file_context needs a file path (e.g. \"src/db.js\")." };
  var node = server.fileNodes[p];
  if (node) return { node: node };
  // A member id (file:<path>#...) resolves to its owning file.
  var hash = p.indexOf("#");
  if (hash !== -1 && server.fileNodes[p.slice(0, hash)]) {
    return { node: server.fileNodes[p.slice(0, hash)] };
  }
  var base = p.split("/").pop();
  var suggestions = Object.keys(server.fileNodes)
    .filter(function (f) { return f.split("/").pop() === base; })
    .sort().slice(0, 5);
  var message = "unknown file: \"" + p + "\" (" + fileCount(server) + " files in this graph)";
  if (suggestions.length) message += ". Did you mean: " + suggestions.join(", ") + "?";
  return { error: message };
}

function edgeView(edge) {
  return { file: edge.to, relationship: edge.relationship, label: edge.label };
}

function getFileContext(server, args) {
  var resolved = resolveFile(server, args && args.file);
  if (resolved.error) return toolError(resolved.error);
  var node = resolved.node;
  var file = node.path;
  var members = server.memberNodes
    .filter(function (m) { return (m.file || m.path) === file; })
    .map(function (m) {
      return { id: m.id, name: m.name, type: m.type, methods: m.methods || [], properties: m.properties || [] };
    })
    .sort(function (a, b) { return a.name < b.name ? -1 : a.name > b.name ? 1 : 0; });
  var dependsOn = (server.outgoing[file] || []).map(function (e) {
    return { file: e.to, relationship: e.relationship, label: edgeLabel(e.relationship) };
  });
  var dependedOnBy = (server.incoming[file] || []).map(function (e) {
    return { file: e.from, relationship: e.relationship, label: edgeLabel(e.relationship) };
  });
  return toolResult({
    file: file,
    id: node.id,
    type: node.type,
    summary: node.summary || "",
    capabilities: node.capabilities || [],
    // Top-level functions become methods of the file node, not member nodes;
    // classes/objects become member nodes. Both are "what the file defines".
    methods: node.methods || [],
    properties: node.properties || [],
    members: members,
    dependsOn: dependsOn,
    dependedOnBy: dependedOnBy,
    counts: {
      members: members.length,
      methods: (node.methods || []).length,
      properties: (node.properties || []).length,
      capabilities: (node.capabilities || []).length,
      dependsOn: dependsOn.length,
      dependedOnBy: dependedOnBy.length
    }
  });
}

/** BFS over the reverse file graph. Returns [{file, depth, via}]. */
function transitiveDependents(server, file) {
  var seen = {};
  var out = [];
  var queue = [];
  (server.incoming[file] || []).forEach(function (e) {
    if (!seen[e.from] && e.from !== file) {
      seen[e.from] = true;
      queue.push({ file: e.from, depth: 1, via: file });
    }
  });
  while (queue.length) {
    var cur = queue.shift();
    out.push(cur);
    (server.incoming[cur.file] || []).forEach(function (e) {
      if (!seen[e.from] && e.from !== file) {
        seen[e.from] = true;
        queue.push({ file: e.from, depth: cur.depth + 1, via: cur.file });
      }
    });
  }
  out.sort(function (a, b) { return a.depth - b.depth || (a.file < b.file ? -1 : a.file > b.file ? 1 : 0); });
  return out;
}

function getDependents(server, args) {
  var resolved = resolveFile(server, args && args.file);
  if (resolved.error) return toolError(resolved.error);
  var file = resolved.node.path;
  var direct = (server.incoming[file] || []).map(function (e) { return e.from; }).sort();
  var transitive = args && args.transitive === false ? [] : transitiveDependents(server, file);
  return toolResult({
    file: file,
    direct: direct,
    transitive: transitive,
    total: transitive.length
  });
}

/** Route capability -> { method, path, handler, middleware, line }. Detail is "handler=X[; middleware=a,b]"; old graphs stored the callee there instead. */
function parseRoute(cap) {
  var name = cap.name || "";
  var space = name.indexOf(" ");
  var detail = cap.detail || "";
  var handler = null;
  var middleware = [];
  detail.split(";").forEach(function (part) {
    var kv = part.trim().split("=");
    if (kv.length < 2) return;
    if (kv[0] === "handler") handler = kv[1] || null;
    if (kv[0] === "middleware") middleware = kv[1] ? kv[1].split(",") : [];
  });
  if (handler === null && detail && detail.indexOf("=") === -1) handler = detail;
  return {
    method: space === -1 ? null : name.slice(0, space),
    path: space === -1 ? name : name.slice(space + 1),
    handler: handler,
    middleware: middleware,
    line: typeof cap.line === "number" ? cap.line : null
  };
}

function collectRoutes(server, onlyFile) {
  var routes = [];
  Object.keys(server.fileNodes).sort().forEach(function (file) {
    if (onlyFile && file !== onlyFile) return;
    var node = server.fileNodes[file];
    (node.capabilities || []).forEach(function (cap) {
      if (cap.kind !== "route") return;
      var route = parseRoute(cap);
      route.file = file;
      routes.push(route);
    });
  });
  routes.sort(function (a, b) {
    return (a.path < b.path ? -1 : a.path > b.path ? 1 : 0) ||
      ((a.method || "") < (b.method || "") ? -1 : (a.method || "") > (b.method || "") ? 1 : 0) ||
      (a.file < b.file ? -1 : a.file > b.file ? 1 : 0);
  });
  return routes;
}

function getRoutes(server, args) {
  var onlyFile = null;
  if (args && args.file) {
    var resolved = resolveFile(server, args.file);
    if (resolved.error) return toolError(resolved.error);
    onlyFile = resolved.node.path;
  }
  var routes = collectRoutes(server, onlyFile);
  var files = {};
  routes.forEach(function (r) { files[r.file] = true; });
  return toolResult({
    routes: routes,
    total: routes.length,
    files: Object.keys(files).length,
    note: routes.length ? undefined : "No route capabilities found in this graph. Routes come from server-framework calls (app.get/post/...); file-based routing is not detected yet."
  });
}

function getImpact(server, args) {
  var resolved = resolveFile(server, args && args.file);
  if (resolved.error) return toolError(resolved.error);
  var file = resolved.node.path;
  var node = resolved.node;
  var direct = (server.incoming[file] || []).map(function (e) { return e.from; }).sort();
  var transitive = transitiveDependents(server, file);
  var dependsOn = (server.outgoing[file] || []).map(function (e) { return e.to; }).sort();
  var routes = collectRoutes(server, file);
  return toolResult({
    file: file,
    directDependents: direct,
    transitiveDependents: transitive,
    totalDependents: transitive.length,
    dependsOn: dependsOn,
    routes: routes,
    capabilities: (node.capabilities || []).length,
    summary: node.summary || ""
  });
}

function checkRules(server, args) {
  var a = args || {};
  var rules;
  try {
    if (a.rulesPath) rules = rulesLib.loadRules(a.rulesPath);
    else if (a.rules) rules = rulesLib.normalizeRules(a.rules);
    else return toolError("check_rules needs `rules` (object) or `rulesPath` (path to a wavi-rules.json file).");
  } catch (err) {
    return toolError(err.message);
  }
  var baseline = null;
  try {
    if (a.baselinePath) baseline = rulesLib.loadBaseline(a.baselinePath);
    else if (a.baseline !== undefined) baseline = rulesLib.normalizeBaseline(a.baseline);
  } catch (err) {
    return toolError(err.message);
  }
  var result = rulesLib.evaluateRules(server.graph, rules, baseline);
  return toolResult({
    passed: result.violations.length === 0,
    violations: result.violations,
    waived: result.waived,
    staleWaivers: result.staleWaivers,
    counts: {
      violations: result.violations.length,
      waived: result.waived.length,
      staleWaivers: result.staleWaivers.length
    }
  });
}

var HANDLERS = {
  get_file_context: getFileContext,
  get_dependents: getDependents,
  get_routes: getRoutes,
  get_impact: getImpact,
  check_rules: checkRules
};

function listTools() {
  return TOOLS.map(function (t) {
    return { name: t.name, description: t.description, inputSchema: t.inputSchema };
  });
}

function callTool(server, name, args) {
  var handler = HANDLERS[name];
  if (!handler) return toolError("Unknown tool: " + name + ". Available: " + Object.keys(HANDLERS).join(", "));
  try {
    return handler(server, args || {});
  } catch (err) {
    return toolError("Tool " + name + " failed: " + err.message);
  }
}

/** Answer one JSON-RPC message. Returns a response object, or null for notifications. */
function handleMessage(server, msg) {
  if (!msg || typeof msg !== "object" || Array.isArray(msg)) {
    return { jsonrpc: "2.0", id: null, error: { code: -32600, message: "Invalid Request" } };
  }
  var hasId = msg.id !== undefined && msg.id !== null;
  var method = msg.method;
  if (typeof method !== "string") {
    return hasId ? { jsonrpc: "2.0", id: msg.id, error: { code: -32600, message: "Invalid Request: missing method" } } : null;
  }
  if (method.indexOf("notifications/") === 0) return null;
  if (!hasId) return null; // notification without the prefix: nothing to answer

  function ok(result) { return { jsonrpc: "2.0", id: msg.id, result: result }; }
  function err(code, message) { return { jsonrpc: "2.0", id: msg.id, error: { code: code, message: message } }; }

  var params = msg.params || {};
  switch (method) {
    case "initialize": {
      var requested = params.protocolVersion;
      var version = SUPPORTED_PROTOCOLS.indexOf(requested) !== -1 ? requested : PROTOCOL_VERSION;
      return ok({
        protocolVersion: version,
        capabilities: { tools: {} },
        serverInfo: { name: "wavi", version: pkg.version || "0.0.0" }
      });
    }
    case "ping":
      return ok({});
    case "tools/list":
      return ok({ tools: listTools() });
    case "tools/call": {
      if (!params.name) return err(-32602, "tools/call needs params.name");
      var result = callTool(server, params.name, params.arguments || {});
      return ok(result);
    }
    default:
      return err(-32601, "Method not found: " + method);
  }
}

module.exports = {
  PROTOCOL_VERSION: PROTOCOL_VERSION,
  SUPPORTED_PROTOCOLS: SUPPORTED_PROTOCOLS,
  TOOLS: TOOLS,
  createMcpServer: createMcpServer,
  listTools: listTools,
  callTool: callTool,
  handleMessage: handleMessage,
  resolveFile: resolveFile,
  collectRoutes: collectRoutes
};
