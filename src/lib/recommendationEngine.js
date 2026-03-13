"use strict";
var path = require("path");
var fs = require("fs");
var _ = require("underscore")._;
var sourceCodeRules = require("./sourceCodeRules");

var FILE_TYPES = ["js", "ts", "jsx", "tsx"];
var DEFAULT_ENTRY_BASENAMES = ["index.js", "main.js"];
var DEFAULT_FILE_PROPERTY_COUNT_LIMIT = 20;
var DEFAULT_FILE_FAN_OUT_LIMIT = 10;
var DEFAULT_FILE_METHOD_COUNT_LIMIT = 20;
var DEFAULT_HUB_FAN_IN_LIMIT = 5;
var DEFAULT_HUB_FAN_OUT_LIMIT = 5;
var DEFAULT_CLASS_METHOD_LIMIT = 10;
var DEFAULT_CLASS_PROPERTY_LIMIT = 10;
var DEFAULT_LONG_METHOD_NAME_LENGTH = 50;
var DEFAULT_MAX_DEPENDENCY_CHAIN_DEPTH = 5;
var DEFAULT_UTILITY_CLASS_COUNT_LIMIT = 5;
var DEFAULT_MIN_REPEATED_PROPERTY_SET_SIZE = 3;
var DEFAULT_LAYER_NAMES = ["controller", "service", "repository", "facade", "manager", "helper", "model"];

/**
 * Tarjan's algorithm for strongly connected components (for cycle detection).
 * @param {number} n - number of vertices (node ids 0..n-1 or map to 0..n-1)
 * @param {Array<{from:number,to:number}>} edges - directed edges
 * @returns {Array<number[]>} - list of SCCs (each SCC is array of vertex indices)
 */
function tarjanSCC(n, edges) {
  var adj = [];
  for (var i = 0; i < n; i++) adj[i] = [];
  edges.forEach(function (e) {
    adj[e.from].push(e.to);
  });
  var index = 0;
  var stack = [];
  var indices = [];
  var lowlinks = [];
  var onStack = [];
  var sccs = [];
  for (var i = 0; i < n; i++) {
    indices[i] = -1;
    onStack[i] = false;
  }
  function strongconnect(v) {
    indices[v] = index;
    lowlinks[v] = index;
    index++;
    stack.push(v);
    onStack[v] = true;
    for (var j = 0; j < adj[v].length; j++) {
      var w = adj[v][j];
      if (indices[w] === -1) {
        strongconnect(w);
        lowlinks[v] = Math.min(lowlinks[v], lowlinks[w]);
      } else if (onStack[w]) {
        lowlinks[v] = Math.min(lowlinks[v], indices[w]);
      }
    }
    if (lowlinks[v] === indices[v]) {
      var scc = [];
      var w;
      do {
        w = stack.pop();
        onStack[w] = false;
        scc.push(w);
      } while (w !== v);
      sccs.push(scc);
    }
  }
  for (var v = 0; v < n; v++) {
    if (indices[v] === -1) strongconnect(v);
  }
  return sccs;
}

/**
 * Detect naming style of a string: camelCase, PascalCase, kebab-case, snake_case, or unknown.
 */
function getNamingStyle(name) {
  if (!name || typeof name !== "string") return "unknown";
  var s = name.replace(/\.(js|ts|jsx|tsx|html|css)$/i, "");
  if (/^[a-z][a-zA-Z0-9]*$/.test(s) && s === s.replace(/([A-Z])/g, "_$1").toLowerCase()) return "camelCase";
  if (/^[A-Z][a-zA-Z0-9]*$/.test(s)) return "PascalCase";
  if (/^[a-z][a-z0-9]*(-[a-z0-9]+)*$/.test(s)) return "kebab-case";
  if (/^[a-z][a-z0-9]*(_[a-z0-9]+)*$/.test(s)) return "snake_case";
  return "unknown";
}

/**
 * Get layer from path or name (e.g. controller, service, repository) for AC-11.
 * Returns lowercase layer name or null.
 */
function getLayerFromPathOrName(pathOrName, layerNames) {
  if (!pathOrName || !layerNames || !layerNames.length) return null;
  var s = (pathOrName || "").toLowerCase();
  var basename = path.basename(s).replace(/\.(js|ts|jsx|tsx)$/i, "");
  for (var i = 0; i < layerNames.length; i++) {
    var layer = layerNames[i].toLowerCase();
    if (s.indexOf(layer) !== -1 || basename.indexOf(layer) !== -1) return layer;
  }
  return null;
}

/** Domain keywords in method names for AQ-1 (wrong responsibility allocation). */
var DOMAIN_KEYWORD_GROUPS = [
  ["login", "logout", "auth", "authenticate", "session", "token"],
  ["invoice", "payment", "pay", "billing", "charge", "refund"],
  ["pdf", "export", "generatepdf", "report", "print"],
  ["email", "sendemail", "mail", "notify"],
  ["cart", "checkout", "order", "shipment", "shipping"]
];

/**
 * Extract "domain" of a method name for AQ-1: which keyword group it matches (0, 1, 2, ...).
 * @param {string} methodName - e.g. "publiclogin()"
 * @returns {number|null} - group index or null
 */
function getMethodDomainGroup(methodName) {
  if (!methodName || typeof methodName !== "string") return null;
  var lower = methodName.toLowerCase();
  for (var g = 0; g < DOMAIN_KEYWORD_GROUPS.length; g++) {
    for (var k = 0; k < DOMAIN_KEYWORD_GROUPS[g].length; k++) {
      if (lower.indexOf(DOMAIN_KEYWORD_GROUPS[g][k]) !== -1) return g;
    }
  }
  return null;
}

/**
 * Check if a node name suggests "domain" (Service, Manager, Handler) for AQ-5.
 */
function looksLikeDomainNode(name) {
  if (!name) return false;
  var n = name.toLowerCase();
  return /service|manager|handler|controller|processor$/i.test(n) || n.indexOf("service") !== -1 || n.indexOf("manager") !== -1;
}

/**
 * Check if a node name suggests "infrastructure" for AQ-5 (domain leakage).
 */
function looksLikeInfrastructure(name) {
  if (!name) return false;
  var n = name.toLowerCase();
  return /sql|connection|driver|redis|kafka|httpclient|pool|repository|adapter|impl$/i.test(n) ||
    n.indexOf("sql") !== -1 || n.indexOf("connection") !== -1 || n.indexOf("driver") !== -1;
}

/**
 * Extract name prefix (e.g. "User" from "UserService") for AQ-6, AQ-15.
 */
function getNamePrefix(nodeName) {
  if (!nodeName || typeof nodeName !== "string") return null;
  var match = nodeName.match(/^([A-Z][a-z0-9]+)/);
  return match ? match[1].toLowerCase() : null;
}

/**
 * Extract role suffix (Service, Manager, Handler, etc.) for AQ-6.
 */
function getRoleSuffix(nodeName) {
  if (!nodeName || typeof nodeName !== "string") return null;
  var match = nodeName.match(/(Service|Manager|Handler|Processor|Controller|Helper|Repository|DTO|Entity|Response|Model)$/i);
  return match ? match[1].toLowerCase() : null;
}

/**
 * Extract path "domain" (folder name) for AQ-8: immediate parent dir, normalized (e.g. "user" from ".../users/file.js").
 * Returns null if parent is technical (lib, src, parsers, etc.).
 */
function getPathDomain(pathStr) {
  if (!pathStr) return null;
  var p = pathStr.replace(/\\/g, "/");
  var parts = p.split("/");
  var segment = (parts[parts.length - 2] || "").toLowerCase().replace(/s$/, "");
  if (!segment || segment.length < 2) return null;
  if (/^(lib|src|dist|node_modules|parsers|parser|utils|components|helpers)$/.test(segment)) return null;
  return segment;
}

/** Path segments considered "low-level" (RB-1 Layer Bridging): should not import high-level. */
var LOW_LEVEL_PATH_SEGMENTS = ["utils", "lib", "helper", "helpers"];
/** Path segments considered "high-level" (parsers, domain, services). */
var HIGH_LEVEL_PATH_SEGMENTS = ["parsers", "domain", "services", "core", "business", "models"];
/** Keyword groups for conceptual clustering (RB-2, RB-8): each group is a list of substrings. */
var CONCEPT_KEYWORD_GROUPS = [
  ["cache", "cached", "loadcache", "savecache"],
  ["parser", "parse", "walk", "ast"],
  ["output", "write", "render", "format", "mermaid"],
  ["config", "cfg", "option", "setting"],
  ["log", "warn", "error", "debug"],
  ["db", "database", "repository", "query"],
  ["file", "path", "read", "write", "fs"],
  ["http", "request", "response", "fetch"]
];
/** Generic/semantically poor method name patterns (RB-11 Poor Domain Naming). */
var GENERIC_METHOD_PATTERNS = /^(public|private|protected)?(processData|handleThing|doWork|doSomething|handleData|processThing|execute|run|handle|process)(\(|$)/i;
/** Domain-layer folder names (RB-10 Missing Domain Layer). */
var DOMAIN_LAYER_SEGMENTS = ["domain", "models", "core", "business", "services"];

/**
 * Get path-based layer for RB-1 / RB-9: "low" (utils, lib), "high" (parsers, domain, etc.), or null.
 */
function getPathLayer(pathStr) {
  if (!pathStr) return null;
  var p = (pathStr || "").toLowerCase().replace(/\\/g, "/");
  for (var i = 0; i < LOW_LEVEL_PATH_SEGMENTS.length; i++) {
    if (p.indexOf("/" + LOW_LEVEL_PATH_SEGMENTS[i] + "/") !== -1 || p.indexOf("\\" + LOW_LEVEL_PATH_SEGMENTS[i] + "\\") !== -1) return "low";
  }
  for (var j = 0; j < HIGH_LEVEL_PATH_SEGMENTS.length; j++) {
    if (p.indexOf("/" + HIGH_LEVEL_PATH_SEGMENTS[j] + "/") !== -1 || p.indexOf("\\" + HIGH_LEVEL_PATH_SEGMENTS[j] + "\\") !== -1) return "high";
  }
  return null;
}

/**
 * Count how many CONCEPT_KEYWORD_GROUPS are present in a list of strings (e.g. property/method names).
 */
function countConceptGroups(strings) {
  if (!strings || !strings.length) return 0;
  var combined = strings.join(" ").toLowerCase();
  var count = 0;
  for (var g = 0; g < CONCEPT_KEYWORD_GROUPS.length; g++) {
    for (var k = 0; k < CONCEPT_KEYWORD_GROUPS[g].length; k++) {
      if (combined.indexOf(CONCEPT_KEYWORD_GROUPS[g][k]) !== -1) { count++; break; }
    }
  }
  return count;
}

/**
 * Normalize method name for comparison (strip visibility prefix, lowercase).
 */
function normalizeMethodName(m) {
  var s = (typeof m === "string" ? m : String(m)).toLowerCase();
  return s.replace(/^(public|private|protected)/, "").replace(/\(.*$/, "").trim();
}

/**
 * Get approximate parameter count from method string (e.g. "publicfoo(a, b, c)" -> 3).
 */
function getMethodParamCount(methodStr) {
  if (!methodStr || typeof methodStr !== "string") return 0;
  var match = methodStr.match(/\(([^)]*)\)/);
  if (!match || !match[1]) return 0;
  return match[1].split(",").map(function (s) { return s.trim(); }).filter(Boolean).length;
}

/**
 * True if node has at least one method matching pattern (RegExp or substring).
 */
function hasMethodMatching(node, pattern) {
  if (!node || !node.methods || !node.methods.length) return false;
  var isRegex = pattern instanceof RegExp;
  for (var i = 0; i < node.methods.length; i++) {
    var m = (node.methods[i] && node.methods[i].toLowerCase()) || "";
    if (isRegex) { if (pattern.test(m)) return true; } else if (m.indexOf(pattern.toLowerCase()) !== -1) return true;
  }
  return false;
}

/**
 * True if node has at least one property matching pattern (RegExp or substring).
 */
function hasPropertyMatching(node, pattern) {
  if (!node || !node.properties || !node.properties.length) return false;
  var isRegex = pattern instanceof RegExp;
  for (var i = 0; i < node.properties.length; i++) {
    var p = (node.properties[i] && node.properties[i].toLowerCase()) || "";
    if (isRegex) { if (pattern.test(p)) return true; } else if (p.indexOf(pattern.toLowerCase()) !== -1) return true;
  }
  return false;
}

/**
 * Get normalized method names (without params) that appear in node.
 */
function getNormalizedMethodNames(node) {
  if (!node || !node.methods || !node.methods.length) return [];
  return node.methods.map(normalizeMethodName).filter(Boolean);
}

/** Design pattern recommendation texts: rationale + refactoring one-liner. */
var DP_MESSAGES = {
  strategy: "Encapsulate interchangeable algorithms behind a common interface. Refactoring: Define an interface (e.g. ParserStrategy with parse(file)), make each class implement it, inject the desired strategy into the client.",
  factoryMethod: "Centralize object creation to decouple from concrete classes. Refactoring: Define a factory method that encapsulates instantiation; let subclasses override if needed.",
  abstractFactory: "Provide an interface for creating families of related objects. Refactoring: Create an abstract factory interface and concrete factories per family; client uses the appropriate factory instance.",
  builder: "Separate construction of a complex object from its representation. Refactoring: Create a builder class with setter methods and a build() method; replace long constructors with builder usage.",
  singleton: "Ensure a single instance or use a module if stateless. Refactoring: If state is needed, add private constructor and static getInstance(); if stateless, replace with a plain module exporting functions.",
  facade: "Provide a unified interface to a subsystem. Refactoring: Create a facade class that exposes high-level methods and encapsulates orchestration; clients depend only on the facade.",
  observer: "Define one-to-many dependency for automatic notification. Refactoring: Define a subject with attach/detach; observers implement update(); subject notifies on state changes.",
  command: "Encapsulate a request as an object for parameterization, queuing, undo. Refactoring: Define a Command interface with execute(); concrete commands hold receiver references; invoker triggers commands.",
  state: "Allow an object to alter behavior when internal state changes. Refactoring: Define a State interface; create concrete state classes; context delegates to the current state object.",
  visitor: "Represent an operation on object structure without changing elements. Refactoring: Define Visitor with visit methods per element type; elements implement accept(visitor); add operations by new visitors.",
  composite: "Compose objects into tree structures for part-whole hierarchies. Refactoring: Define a component interface; implement leaf and composite; composite stores children and delegates operations.",
  decorator: "Attach additional responsibilities dynamically. Refactoring: Define a decorator that implements the interface and holds a component reference; override methods to add behavior then delegate.",
  mediator: "Encapsulate how a set of objects interact; promote loose coupling. Refactoring: Create a mediator that references colleagues; colleagues communicate only with the mediator.",
  chainOfResponsibility: "Give multiple objects a chance to handle a request. Refactoring: Define a handler interface with setNext and handle; concrete handlers chain together.",
  prototype: "Create new objects by copying a prototypical instance. Refactoring: Implement clone() in the class; clients create objects by cloning.",
  interpreter: "Define a representation for grammar and an interpreter. Refactoring: Define abstract expression with interpret(); implement terminal and non-terminal expressions; build and interpret AST.",
  memento: "Capture and restore object state without breaking encapsulation. Refactoring: Create a memento class; originator creates/restores from mementos; caretaker manages history.",
  adapter: "Convert an interface to what clients expect. Refactoring: Create an adapter that implements the target interface and holds the adaptee; adapter methods delegate to adaptee."
};

/**
 * Load graph from outDir (wavi-graph.json; fallback: relations.json + nodes from graph).
 */
function loadGraph(outDir) {
  var graphPath = path.join(outDir, "wavi-graph.json");
  if (!fs.existsSync(graphPath)) {
    throw new Error("recommendationEngine: wavi-graph.json not found in " + outDir);
  }
  var data = JSON.parse(fs.readFileSync(graphPath, "utf8"));
  return { nodes: data.nodes || [], edges: data.edges || [] };
}

/**
 * Build indexes: nodeById, jsImport in/out counts, composition targets, file->classes, etc.
 */
function buildIndexes(nodes, edges) {
  var nodeById = {};
  var incomingJsImport = {};
  var outgoingJsImport = {};
  var jsImportEdges = [];
  var compositionTo = {}; // nodeId -> true if has incoming composition
  var fileToClassIds = {}; // file node id -> [class node ids] (classes defined in that file)
  nodes.forEach(function (node) {
    nodeById[node.id] = node;
    incomingJsImport[node.id] = 0;
    outgoingJsImport[node.id] = 0;
  });
  edges.forEach(function (e) {
    if (e.relationship === "jsImport") {
      incomingJsImport[e.to] = (incomingJsImport[e.to] || 0) + 1;
      outgoingJsImport[e.from] = (outgoingJsImport[e.from] || 0) + 1;
      jsImportEdges.push({ from: e.from, to: e.to });
    }
    if (e.relationship === "composition") {
      compositionTo[e.to] = true;
      if (!fileToClassIds[e.from]) fileToClassIds[e.from] = [];
      fileToClassIds[e.from].push(e.to);
    }
  });
  return {
    nodeById: nodeById,
    incomingJsImport: incomingJsImport,
    outgoingJsImport: outgoingJsImport,
    jsImportEdges: jsImportEdges,
    compositionTo: compositionTo,
    fileToClassIds: fileToClassIds,
    nodes: nodes,
    edges: edges
  };
}

/**
 * Check if node is an entry point (basename in entryBasenames).
 */
function isEntry(node, entryBasenames) {
  var p = node.path || node.name || "";
  var base = path.basename(p);
  return entryBasenames && entryBasenames.indexOf(base) !== -1;
}

/**
 * Check if node is a file node (type in FILE_TYPES).
 */
function isFileNode(node) {
  return node && FILE_TYPES.indexOf(node.type) !== -1;
}

/**
 * Check if node is a class node.
 */
function isClassNode(node) {
  return node && node.type === "class";
}

/**
 * Run all graph-based rules and architecture rules. Returns { recommendations: [...] }.
 */
function runRules(indexes, options) {
  var opts = options || {};
  var entryBasenames = opts.entryBasenames || DEFAULT_ENTRY_BASENAMES;
  var filePropertyCountLimit = opts.filePropertyCountLimit !== undefined ? opts.filePropertyCountLimit : DEFAULT_FILE_PROPERTY_COUNT_LIMIT;
  var fileFanOutLimit = opts.fileFanOutLimit !== undefined ? opts.fileFanOutLimit : DEFAULT_FILE_FAN_OUT_LIMIT;
  var fileMethodCountLimit = opts.fileMethodCountLimit !== undefined ? opts.fileMethodCountLimit : DEFAULT_FILE_METHOD_COUNT_LIMIT;
  var hubFanInLimit = opts.hubFanInLimit !== undefined ? opts.hubFanInLimit : DEFAULT_HUB_FAN_IN_LIMIT;
  var hubFanOutLimit = opts.hubFanOutLimit !== undefined ? opts.hubFanOutLimit : DEFAULT_HUB_FAN_OUT_LIMIT;
  var classMethodLimit = opts.classMethodLimit !== undefined ? opts.classMethodLimit : DEFAULT_CLASS_METHOD_LIMIT;
  var classPropertyLimit = opts.classPropertyLimit !== undefined ? opts.classPropertyLimit : DEFAULT_CLASS_PROPERTY_LIMIT;
  var longMethodNameLength = opts.longMethodNameLength !== undefined ? opts.longMethodNameLength : DEFAULT_LONG_METHOD_NAME_LENGTH;
  var maxDependencyChainDepth = opts.maxDependencyChainDepth !== undefined ? opts.maxDependencyChainDepth : DEFAULT_MAX_DEPENDENCY_CHAIN_DEPTH;
  var utilityClassCountLimit = opts.utilityClassCountLimit !== undefined ? opts.utilityClassCountLimit : DEFAULT_UTILITY_CLASS_COUNT_LIMIT;
  var minRepeatedPropertySetSize = opts.minRepeatedPropertySetSize !== undefined ? opts.minRepeatedPropertySetSize : DEFAULT_MIN_REPEATED_PROPERTY_SET_SIZE;
  var layerNames = opts.layerNames || DEFAULT_LAYER_NAMES;

  var nodeById = indexes.nodeById;
  var incomingJsImport = indexes.incomingJsImport;
  var outgoingJsImport = indexes.outgoingJsImport;
  var jsImportEdges = indexes.jsImportEdges;
  var compositionTo = indexes.compositionTo;
  var fileToClassIds = indexes.fileToClassIds;
  var nodes = indexes.nodes;

  var recommendations = [];

  function addFinding(ruleId, title, severity, item) {
    var r = recommendations.find(function (rec) { return rec.ruleId === ruleId; });
    if (!r) {
      r = { ruleId: ruleId, title: title, severity: severity || "info", items: [] };
      recommendations.push(r);
    }
    r.items.push(item);
  }

  function nodeItem(node, message) {
    return {
      nodeId: node.id,
      name: node.name,
      path: node.path || node.file || node.name,
      message: message
    };
  }

  // --- Rule 1: Dead Code ---
  nodes.forEach(function (node) {
    if (!isFileNode(node)) return;
    if (incomingJsImport[node.id] !== 0) return;
    if (isEntry(node, entryBasenames)) return;
    addFinding("dead-code", "Dead Code", "high", nodeItem(node, "No incoming imports and not an entry point. Remove if truly dead or document its purpose."));
  });

  // --- Rule 2: God File ---
  nodes.forEach(function (node) {
    if (!isFileNode(node)) return;
    var props = (node.properties && node.properties.length) || 0;
    var out = outgoingJsImport[node.id] || 0;
    if (props > filePropertyCountLimit || out > fileFanOutLimit) {
      var msg = [];
      if (props > filePropertyCountLimit) msg.push(props + " properties (limit " + filePropertyCountLimit + ")");
      if (out > fileFanOutLimit) msg.push(out + " outgoing imports (limit " + fileFanOutLimit + ")");
      addFinding("god-file", "God File (High Cohesion Violation)", "medium", nodeItem(node, "Split into smaller modules: " + msg.join("; ") + "."));
    }
  });

  // --- Rule 3: God Class ---
  nodes.forEach(function (node) {
    if (!isClassNode(node)) return;
    var methods = (node.methods && node.methods.length) || 0;
    var props = (node.properties && node.properties.length) || 0;
    if (methods > classMethodLimit || props > classPropertyLimit) {
      var msg = [];
      if (methods > classMethodLimit) msg.push(methods + " methods (limit " + classMethodLimit + ")");
      if (props > classPropertyLimit) msg.push(props + " properties (limit " + classPropertyLimit + ")");
      addFinding("god-class", "God Class", "medium", nodeItem(node, "Refactor into smaller classes: " + msg.join("; ") + "."));
    }
  });

  // --- Rule 4: Hub ---
  nodes.forEach(function (node) {
    var in_ = incomingJsImport[node.id] || 0;
    var out = outgoingJsImport[node.id] || 0;
    if (in_ > hubFanInLimit && out > hubFanOutLimit) {
      addFinding("hub", "Hub (High Fan-In + Fan-Out)", "medium", nodeItem(node, "High fan-in (" + in_ + ") and fan-out (" + out + "). Introduce abstractions or split."));
    }
  });

  // --- Rule 5: Cyclic Dependency ---
  var maxId = -1;
  nodes.forEach(function (n) { if (n.id > maxId) maxId = n.id; });
  var nNodes = maxId + 1;
  var sccs = tarjanSCC(nNodes, jsImportEdges);
  sccs.forEach(function (scc) {
    if (scc.length <= 1) return;
    var names = scc.map(function (id) {
      var n = nodeById[id];
      return n ? (n.name || n.path || "id " + id) : "id " + id;
    });
    addFinding("cyclic-dependency", "Cyclic Dependency", "high", {
      nodeId: null,
      name: null,
      path: null,
      message: "Cycle: " + names.join(" → ") + ". Break cycle (extract shared module, dependency inversion, or merge)."
    });
  });

  // --- Rule 6: Orphan Class ---
  nodes.forEach(function (node) {
    if (!isClassNode(node)) return;
    if (compositionTo[node.id]) return;
    addFinding("orphan-class", "Orphan Class", "medium", nodeItem(node, "No file defines this class (no incoming composition). Verify or remove."));
  });

  // --- Rule 7: Data Class ---
  nodes.forEach(function (node) {
    if (!isClassNode(node)) return;
    var props = (node.properties && node.properties.length) || 0;
    var methods = (node.methods && node.methods.length) || 0;
    if (props > 0 && methods === 0) {
      addFinding("data-class", "Data Class", "info", nodeItem(node, "Properties but no methods. Move behavior into class or use plain data structure."));
    }
  });

  // --- Rule 8: Utility Class ---
  nodes.forEach(function (node) {
    if (!isClassNode(node)) return;
    var methods = (node.methods && node.methods.length) || 0;
    var props = (node.properties && node.properties.length) || 0;
    if (methods > 0 && props === 0) {
      addFinding("utility-class", "Utility Class (Stateless)", "info", nodeItem(node, "Methods but no properties. Consider converting to module with exported functions."));
    }
  });

  // --- Rule 9: Bloated File ---
  nodes.forEach(function (node) {
    if (!isFileNode(node)) return;
    var totalMethods = (node.methods && node.methods.length) || 0;
    var classIds = fileToClassIds[node.id];
    if (classIds) {
      classIds.forEach(function (cid) {
        var c = nodeById[cid];
        if (c && c.methods) totalMethods += c.methods.length;
      });
    }
    if (totalMethods > fileMethodCountLimit) {
      addFinding("bloated-file", "Bloated File (Too Many Methods)", "medium", nodeItem(node, totalMethods + " methods (limit " + fileMethodCountLimit + "). Split by cohesive functionality."));
    }
  });

  // --- Rule 10: Long Method Names ---
  nodes.forEach(function (node) {
    if (!node.methods || !node.methods.length) return;
    node.methods.forEach(function (m) {
      var methodStr = typeof m === "string" ? m : String(m);
      var len = methodStr.length;
      if (len > longMethodNameLength) {
        addFinding("long-method-names", "Long Method Names", "info", {
          nodeId: node.id,
          name: node.name,
          path: node.path || node.file || node.name,
          message: "Method name length " + len + " > " + longMethodNameLength + ": " + methodStr.slice(0, 60) + (methodStr.length > 60 ? "..." : "")
        });
      }
    });
  });

  // --- Rule 11: Inconsistent Naming ---
  var styleCounts = {};
  nodes.forEach(function (node) {
    var name = node.path || node.name || "";
    var base = path.basename(name).replace(/\.(js|ts|jsx|tsx|html|css)$/i, "");
    if (!base) return;
    var style = getNamingStyle(base);
    if (style !== "unknown") styleCounts[style] = (styleCounts[style] || 0) + 1;
    if (isClassNode(node) && node.name) {
      var cStyle = getNamingStyle(node.name);
      if (cStyle !== "unknown") styleCounts[cStyle] = (styleCounts[cStyle] || 0) + 1;
    }
  });
  var stylesPresent = Object.keys(styleCounts).filter(function (s) { return styleCounts[s] > 0; });
  if (stylesPresent.length > 1) {
    var examples = nodes.slice(0, 5).map(function (n) {
      var p = n.path || n.name || "";
      return path.basename(p);
    }).filter(Boolean);
    addFinding("inconsistent-naming", "Inconsistent Naming Convention", "info", {
      nodeId: null,
      name: null,
      path: null,
      message: "Mixed styles detected: " + stylesPresent.join(", ") + ". Standardize per style guide. Examples: " + examples.slice(0, 3).join(", ")
    });
  }

  // --- Rule 12: Isolated Module ---
  nodes.forEach(function (node) {
    if (!isFileNode(node)) return;
    if ((outgoingJsImport[node.id] || 0) !== 0) return;
    if (isEntry(node, entryBasenames)) return;
    addFinding("isolated-module", "Isolated Module (No Dependencies)", "info", nodeItem(node, "Zero outgoing imports and not entry. Evaluate if needed or extract as library."));
  });

  // --- Rule 13: Dense Import Cluster ---
  var jsImportGraph = {};
  jsImportEdges.forEach(function (e) {
    if (!jsImportGraph[e.from]) jsImportGraph[e.from] = [];
    jsImportGraph[e.from].push(e.to);
  });
  var nodeIds = Object.keys(nodeById).map(Number);
  var fileNodeIds = nodes.filter(isFileNode).map(function (n) { return n.id; });
  if (fileNodeIds.length >= 2) {
    var internalEdgeCount = {};
    fileNodeIds.forEach(function (id) { internalEdgeCount[id] = 0; });
    var externalEdgeCount = {};
    fileNodeIds.forEach(function (id) { externalEdgeCount[id] = 0; });
    jsImportEdges.forEach(function (e) {
      var fromFile = isFileNode(nodeById[e.from]);
      var toFile = isFileNode(nodeById[e.to]);
      if (fromFile && toFile) {
        internalEdgeCount[e.from] = (internalEdgeCount[e.from] || 0) + 1;
      }
      if (fromFile) externalEdgeCount[e.from] = (externalEdgeCount[e.from] || 0) + 1;
    });
    var dense = fileNodeIds.filter(function (id) {
      var internal = internalEdgeCount[id] || 0;
      var external = externalEdgeCount[id] || 0;
      return internal >= 2 && external <= 5;
    });
    if (dense.length >= 2) {
      var clusterNames = dense.slice(0, 5).map(function (id) {
        var n = nodeById[id];
        return n ? (n.name || n.path) : id;
      });
      addFinding("dense-import-cluster", "Dense Import Cluster", "info", {
        nodeId: null,
        name: null,
        path: null,
        message: "Dense subgraph with few external links. Consider a facade. Nodes: " + clusterNames.join(", ")
      });
    }
  }

  // --- AC-2: Too Many Layers (max dependency chain depth) ---
  var entryIds = nodes.filter(function (n) { return isFileNode(n) && isEntry(n, entryBasenames); }).map(function (n) { return n.id; });
  if (entryIds.length > 0) {
    var depth = {};
    nodeIds.forEach(function (id) { depth[id] = -1; });
    entryIds.forEach(function (id) { depth[id] = 0; });
    var queue = entryIds.slice();
    var maxDepth = 0;
    while (queue.length > 0) {
      var u = queue.shift();
      var neighbors = jsImportGraph[u] || [];
      for (var i = 0; i < neighbors.length; i++) {
        var v = neighbors[i];
        var d = depth[u] + 1;
        if (depth[v] === -1 || depth[v] < d) {
          depth[v] = d;
          if (d > maxDepth) maxDepth = d;
          queue.push(v);
        }
      }
    }
    if (maxDepth > maxDependencyChainDepth) {
      addFinding("ac-too-many-layers", "Too Many Layers", "medium", {
        nodeId: null,
        name: null,
        path: null,
        message: "Max dependency chain depth from entries is " + maxDepth + " (limit " + maxDependencyChainDepth + "). Consider flattening."
      });
    }
  }

  // --- AC-3: Data Clumps (repeated property sets) ---
  var classNodes = nodes.filter(isClassNode);
  if (classNodes.length >= 2 && minRepeatedPropertySetSize >= 2) {
    var propSetToNodes = {};
    classNodes.forEach(function (node) {
      var props = (node.properties && node.properties.slice().sort()) || [];
      if (props.length < minRepeatedPropertySetSize) return;
      var key = props.join("\n");
      if (!propSetToNodes[key]) propSetToNodes[key] = [];
      propSetToNodes[key].push(node);
    });
    Object.keys(propSetToNodes).forEach(function (key) {
      var list = propSetToNodes[key];
      if (list.length >= 2) {
        var names = list.slice(0, 3).map(function (n) { return n.name || n.path; });
        addFinding("ac-data-clumps", "Data Clumps", "info", {
          nodeId: null,
          name: null,
          path: null,
          message: "Repeated property set in " + list.length + " classes. Extract to Value Object. Examples: " + names.join(", ")
        });
      }
    });
  }

  // --- AC-7: Bidirectional associations (mutual jsImport) ---
  var mutual = {};
  jsImportEdges.forEach(function (e) {
    if (e.relationship !== "jsImport") return;
    var a = e.from;
    var b = e.to;
    var key = a < b ? a + "," + b : b + "," + a;
    if (mutual[key]) return;
    var hasReverse = jsImportEdges.some(function (e2) {
      return e2.relationship === "jsImport" && e2.from === b && e2.to === a;
    });
    if (hasReverse) mutual[key] = [a, b];
  });
  Object.keys(mutual).forEach(function (key) {
    var pair = mutual[key];
    var na = nodeById[pair[0]];
    var nb = nodeById[pair[1]];
    var nameA = na ? (na.name || na.path) : pair[0];
    var nameB = nb ? (nb.name || nb.path) : pair[1];
    addFinding("ac-bidirectional", "Bidirectional Associations", "info", {
      nodeId: null,
      name: null,
      path: null,
      message: "Mutual import: " + nameA + " ↔ " + nameB + ". May cause complex object graphs; consider decoupling."
    });
  });

  // --- AC-9: Utility Class Explosion ---
  var utilityCount = nodes.filter(function (node) {
    if (!isClassNode(node)) return false;
    var methods = (node.methods && node.methods.length) || 0;
    var props = (node.properties && node.properties.length) || 0;
    return methods > 0 && props === 0;
  }).length;
  if (utilityCount > utilityClassCountLimit) {
    addFinding("ac-utility-explosion", "Utility Class Explosion", "info", {
      nodeId: null,
      name: null,
      path: null,
      message: utilityCount + " utility-style classes (limit " + utilityClassCountLimit + "). Consider domain-focused modules."
    });
  }

  // --- AC-10: Poor Package Structure (technical vs domain dirs) ---
  var topDirs = {};
  nodes.filter(isFileNode).forEach(function (node) {
    var p = (node.path || node.name || "").replace(/\\/g, "/");
    var parts = p.split("/");
    var top = parts[parts.length - 2] || ""; // parent dir of file
    if (top) topDirs[top.toLowerCase()] = (topDirs[top.toLowerCase()] || 0) + 1;
  });
  var technicalCount = 0;
  Object.keys(topDirs).forEach(function (dir) {
    if (layerNames.some(function (l) { return dir.indexOf(l.toLowerCase()) !== -1; })) {
      technicalCount += topDirs[dir];
    }
  });
  var totalFiles = nodes.filter(isFileNode).length;
  if (totalFiles >= 3 && technicalCount >= totalFiles * 0.7) {
    addFinding("ac-poor-package", "Poor Package Structure", "info", {
      nodeId: null,
      name: null,
      path: null,
      message: "Directories appear grouped by technical type (e.g. controller, service). Consider domain-based packages (e.g. orders/, users/)."
    });
  }

  // --- AC-11: Missing Dependency Direction (lower->higher layer) ---
  var layerOrder = {};
  layerNames.forEach(function (name, idx) {
    layerOrder[name.toLowerCase()] = idx;
  });
  jsImportEdges.forEach(function (e) {
    if (e.relationship !== "jsImport") return;
    var fromNode = nodeById[e.from];
    var toNode = nodeById[e.to];
    if (!fromNode || !toNode) return;
    var fromLayer = getLayerFromPathOrName(fromNode.path || fromNode.name, layerNames);
    var toLayer = getLayerFromPathOrName(toNode.path || toNode.name, layerNames);
    if (fromLayer && toLayer) {
      var fromOrder = layerOrder[fromLayer];
      var toOrder = layerOrder[toLayer];
      if (typeof fromOrder === "number" && typeof toOrder === "number" && fromOrder > toOrder) {
        addFinding("ac-wrong-dependency-direction", "Missing Dependency Direction", "medium", {
          nodeId: e.from,
          name: fromNode.name,
          path: fromNode.path || fromNode.name,
          message: "Lower-level (" + fromLayer + ") depends on higher-level (" + toLayer + "). Prefer: higher → lower (e.g. Controller → Service → Repository)."
        });
      }
    }
  });

  // --- AQ-1: Wrong Responsibility Allocation (mixed domains in one class) ---
  nodes.filter(isClassNode).forEach(function (node) {
    if (!node.methods || node.methods.length < 2) return;
    var groups = {};
    node.methods.forEach(function (m) {
      var g = getMethodDomainGroup(typeof m === "string" ? m : String(m));
      if (g !== null) groups[g] = true;
    });
    var groupCount = Object.keys(groups).length;
    if (groupCount >= 2) {
      addFinding("aq-wrong-responsibility", "Wrong Responsibility Allocation", "info", nodeItem(node, "Class methods suggest mixed domains (e.g. auth, billing, export). Consider splitting by responsibility."));
    }
  });

  // --- AQ-5: Domain Model Leakage (domain node depends on infrastructure) ---
  jsImportEdges.forEach(function (e) {
    var fromNode = nodeById[e.from];
    var toNode = nodeById[e.to];
    if (!fromNode || !toNode) return;
    var fromName = fromNode.name || fromNode.path || "";
    var toName = toNode.name || toNode.path || "";
    if (looksLikeDomainNode(fromName) && looksLikeInfrastructure(toName)) {
      addFinding("aq-domain-leakage", "Domain Model Leakage", "medium", nodeItem(fromNode, "Domain-like module depends on infrastructure (\"" + toName + "\"). Prefer abstraction (e.g. OrderRepository instead of SQLConnection)."));
    }
  });

  // --- AQ-6: Inconsistent Modeling Style (same prefix, many different role suffixes) ---
  var prefixToSuffixes = {};
  classNodes.forEach(function (node) {
    var name = node.name || "";
    var prefix = getNamePrefix(name);
    var suffix = getRoleSuffix(name);
    if (prefix && suffix) {
      if (!prefixToSuffixes[prefix]) prefixToSuffixes[prefix] = {};
      prefixToSuffixes[prefix][suffix] = true;
    }
  });
  Object.keys(prefixToSuffixes).forEach(function (prefix) {
    var suffixes = Object.keys(prefixToSuffixes[prefix]);
    if (suffixes.length >= 3) {
      addFinding("aq-inconsistent-modeling", "Inconsistent Modeling Style", "info", {
        nodeId: null,
        name: null,
        path: null,
        message: "Same domain prefix (\"" + prefix + "\") with mixed role suffixes: " + suffixes.join(", ") + ". Consider consistent naming (e.g. all *Service or all *Manager)."
      });
    }
  });

  // --- AQ-8: Poor Module Boundaries (path domain vs class domain mismatch) ---
  classNodes.forEach(function (node) {
    var pathStr = node.path || node.file || "";
    var pathDomain = getPathDomain(pathStr);
    var classPrefix = getNamePrefix(node.name || "");
    if (!pathDomain || !classPrefix || pathDomain === classPrefix) return;
    if (pathDomain.length < 3 || classPrefix.length < 3) return;
    addFinding("aq-poor-module-boundaries", "Poor Module Boundaries", "info", nodeItem(node, "Class \"" + (node.name || "") + "\" (domain \"" + classPrefix + "\") lives under path suggesting \"" + pathDomain + "\". May indicate wrong module ownership."));
  });

  // --- AQ-9: Hidden Coupling Through Data (same prefix + DTO/Entity/Response/Model with similar props) ---
  var dataModelSuffixes = ["dto", "entity", "response", "model", "cache", "view"];
  var prefixToDataNodes = {};
  classNodes.forEach(function (node) {
    var name = (node.name || "").toLowerCase();
    var suffix = getRoleSuffix(node.name || "");
    if (!suffix || dataModelSuffixes.indexOf(suffix) === -1) return;
    var prefix = getNamePrefix(node.name || "");
    if (!prefix) return;
    if (!prefixToDataNodes[prefix]) prefixToDataNodes[prefix] = [];
    prefixToDataNodes[prefix].push(node);
  });
  Object.keys(prefixToDataNodes).forEach(function (prefix) {
    var list = prefixToDataNodes[prefix];
    if (list.length < 2) return;
    var propKeys = {};
    list.forEach(function (node) {
      var props = (node.properties && node.properties.slice().sort()) || [];
      var key = props.join("\n");
      propKeys[key] = (propKeys[key] || 0) + 1;
    });
    var hasSimilar = Object.keys(propKeys).some(function (k) { return propKeys[k] >= 2; });
    if (hasSimilar) {
      var names = list.slice(0, 4).map(function (n) { return n.name; });
      addFinding("aq-hidden-coupling-data", "Hidden Coupling Through Data", "info", {
        nodeId: null,
        name: null,
        path: null,
        message: "Multiple data-style classes with same prefix (\"" + prefix + "\") and similar properties: " + names.join(", ") + ". Consider single abstraction or shared value type."
      });
    }
  });

  // --- AQ-10: Architectural Layer Violations (Controller → Repository without Service) ---
  jsImportEdges.forEach(function (e) {
    if (e.relationship !== "jsImport") return;
    var fromNode = nodeById[e.from];
    var toNode = nodeById[e.to];
    if (!fromNode || !toNode) return;
    var fromLayer = getLayerFromPathOrName(fromNode.path || fromNode.name, layerNames);
    var toLayer = getLayerFromPathOrName(toNode.path || toNode.name, layerNames);
    if (fromLayer === "controller" && toLayer === "repository") {
      addFinding("aq-layer-violation", "Architectural Layer Violation", "medium", nodeItem(fromNode, "Controller depends directly on Repository. Prefer Controller → Service → Repository."));
    }
  });

  // --- AQ-15: Conceptual Duplication (same prefix, multiple Manager/Service/Controller/Helper) ---
  var prefixToRoleCount = {};
  classNodes.forEach(function (node) {
    var prefix = getNamePrefix(node.name || "");
    var suffix = getRoleSuffix(node.name || "");
    if (!prefix || !suffix) return;
    var key = prefix;
    if (!prefixToRoleCount[key]) prefixToRoleCount[key] = {};
    prefixToRoleCount[key][suffix] = (prefixToRoleCount[key][suffix] || 0) + 1;
  });
  Object.keys(prefixToRoleCount).forEach(function (prefix) {
    var roles = Object.keys(prefixToRoleCount[prefix]);
    var roleCount = roles.length;
    var total = roles.reduce(function (sum, r) { return sum + prefixToRoleCount[prefix][r]; }, 0);
    if (roleCount >= 2 && total >= 3) {
      addFinding("aq-conceptual-duplication", "Conceptual Duplication", "info", {
        nodeId: null,
        name: null,
        path: null,
        message: "Same concept (\"" + prefix + "\") split across multiple roles: " + roles.join(", ") + ". May indicate overlapping responsibilities (AccountManager, AccountService, etc.)."
      });
    }
  });

  // --- RB-1: Layer Bridging (low-level imports high-level) ---
  jsImportEdges.forEach(function (e) {
    if (e.relationship !== "jsImport") return;
    var fromNode = nodeById[e.from];
    var toNode = nodeById[e.to];
    if (!fromNode || !toNode) return;
    var fromPath = fromNode.path || fromNode.name || "";
    var toPath = toNode.path || toNode.name || "";
    if (getPathLayer(fromPath) === "low" && getPathLayer(toPath) === "high") {
      addFinding("rb-layer-bridging", "Layer Bridging (Architecture Intent Violation)", "medium", nodeItem(fromNode, "Low-level module (utils/lib) imports high-level (\"" + toPath + "\"). Invert dependency or move logic to the appropriate layer."));
    }
  });

  // --- RB-2: Conceptual Clustering Mismatch (file mixes multiple domain concepts) ---
  nodes.forEach(function (node) {
    if (!isFileNode(node)) return;
    var all = (node.properties || []).concat(node.methods || []);
    if (all.length < 3) return;
    var groups = countConceptGroups(all);
    if (groups >= 2) {
      addFinding("rb-conceptual-clustering", "Conceptual Clustering Mismatch", "info", nodeItem(node, "File mixes " + groups + " distinct domain concepts (e.g. cache, parser, output). Split by single responsibility."));
    }
  });

  // --- RB-3: Missing Domain Abstraction (similar method sets across classes, no shared base) ---
  var methodSetToNodes = {};
  classNodes.forEach(function (node) {
    var methods = (node.methods || []).map(normalizeMethodName).sort();
    if (methods.length < 2) return;
    var key = methods.join(",");
    if (!methodSetToNodes[key]) methodSetToNodes[key] = [];
    methodSetToNodes[key].push(node);
  });
  Object.keys(methodSetToNodes).forEach(function (key) {
    var list = methodSetToNodes[key];
    if (list.length >= 2) {
      var names = list.slice(0, 3).map(function (n) { return n.name || n.path; });
      addFinding("rb-missing-abstraction", "Missing Domain Abstraction (Duplicate Behavior)", "info", {
        nodeId: null,
        name: null,
        path: null,
        message: list.length + " classes share similar method structure. Consider a base class or interface. Examples: " + names.join(", ")
      });
    }
  });

  // --- RB-5: Ambiguous Utility Hub (utils/helpers with high fan-in and diverse methods) ---
  nodes.forEach(function (node) {
    if (!isFileNode(node)) return;
    var p = (node.path || node.name || "").toLowerCase();
    var base = path.basename(p);
    var isUtil = p.indexOf("util") !== -1 || p.indexOf("helper") !== -1 || base === "utils.js" || base === "helpers.js";
    if (!isUtil) return;
    var fanIn = incomingJsImport[node.id] || 0;
    if (fanIn < hubFanInLimit) return;
    var methods = (node.methods || []).concat((node.properties || []));
    var groups = countConceptGroups(methods);
    if (groups >= 2) {
      addFinding("rb-ambiguous-utility-hub", "Ambiguous Utility Hub", "info", nodeItem(node, "Utility/helper module with high fan-in and diverse functions. Split into domain-specific modules."));
    }
  });

  // --- RB-6: Orphaned Domain Concept (rich class with no incoming composition) ---
  nodes.forEach(function (node) {
    if (!isClassNode(node)) return;
    if (compositionTo[node.id]) return;
    var methods = (node.methods && node.methods.length) || 0;
    if (methods >= 5) {
      addFinding("rb-orphaned-domain-concept", "Orphaned Domain Concept", "medium", nodeItem(node, "Class with " + methods + " methods has no defining file (no composition). Verify usage or remove."));
    }
  });

  // --- RB-7: Inconsistent Naming Across Layers (same parent dir, mixed naming styles) ---
  var dirToNodes = {};
  nodes.filter(isFileNode).forEach(function (node) {
    var p = (node.path || node.name || "").replace(/\\/g, "/");
    var parts = p.split("/");
    var parentDir = parts[parts.length - 2] || "";
    if (!parentDir) return;
    if (!dirToNodes[parentDir]) dirToNodes[parentDir] = [];
    dirToNodes[parentDir].push(node);
  });
  Object.keys(dirToNodes).forEach(function (dir) {
    var list = dirToNodes[dir];
    if (list.length < 2) return;
    var styles = {};
    list.forEach(function (node) {
      var base = path.basename(node.path || node.name || "");
      var style = getNamingStyle(base);
      if (style !== "unknown") styles[style] = true;
    });
    if (Object.keys(styles).length >= 2) {
      addFinding("rb-inconsistent-naming-across-layers", "Inconsistent Naming Across Layers", "info", {
        nodeId: null,
        name: null,
        path: null,
        message: "Files under \"" + dir + "/\" use mixed naming (e.g. CssParser vs html.js). Standardize per style guide."
      });
    }
  });

  // --- RB-8: God File with Cross-Cutting Concerns ---
  nodes.forEach(function (node) {
    if (!isFileNode(node)) return;
    var out = outgoingJsImport[node.id] || 0;
    if (out < fileFanOutLimit) return;
    var all = (node.properties || []).concat(node.methods || []);
    var groups = countConceptGroups(all);
    if (groups >= 3) {
      addFinding("rb-god-file-cross-cutting", "God File with Cross-Cutting Concerns", "medium", nodeItem(node, "High fan-out and " + groups + " cross-cutting concerns (log, cache, config, etc.). Extract into separate modules."));
    }
  });

  // --- RB-9: Long-Range Circular Dependency (cycle spans multiple path layers) ---
  var maxId = -1;
  nodes.forEach(function (n) { if (n.id > maxId) maxId = n.id; });
  var nNodes = maxId + 1;
  var sccsForRb9 = tarjanSCC(nNodes, jsImportEdges);
  sccsForRb9.forEach(function (scc) {
    if (scc.length <= 1) return;
    var layers = {};
    scc.forEach(function (id) {
      var n = nodeById[id];
      var layer = n ? getPathLayer(n.path || n.name) : null;
      if (layer) layers[layer] = true;
    });
    if (Object.keys(layers).length >= 2) {
      var names = scc.slice(0, 4).map(function (id) {
        var n = nodeById[id];
        return n ? (n.name || n.path) : id;
      });
      addFinding("rb-long-range-cycle", "Long-Range Circular Dependency", "high", {
        nodeId: null,
        name: null,
        path: null,
        message: "Cycle spans multiple layers (e.g. util ↔ parser). Break by interface or move shared code to neutral module. Involved: " + names.join(", ")
      });
    }
  });

  // --- RB-10: Missing Domain Layer ---
  var hasDomainLayer = false;
  nodes.filter(isFileNode).forEach(function (node) {
    var p = (node.path || node.name || "").toLowerCase().replace(/\\/g, "/");
    for (var d = 0; d < DOMAIN_LAYER_SEGMENTS.length; d++) {
      if (p.indexOf("/" + DOMAIN_LAYER_SEGMENTS[d] + "/") !== -1) { hasDomainLayer = true; return; }
    }
  });
  var fileCount = nodes.filter(isFileNode).length;
  if (fileCount >= 5 && !hasDomainLayer) {
    addFinding("rb-missing-domain-layer", "Missing Domain Layer", "info", {
      nodeId: null,
      name: null,
      path: null,
      message: "No dedicated domain/models/core layer; code is in parsers/, utils/, lib/. Consider a domain/ layer for business logic."
    });
  }

  // --- RB-11: Poor Domain Naming (generic method names) ---
  nodes.forEach(function (node) {
    if (!node.methods || !node.methods.length) return;
    node.methods.forEach(function (m) {
      var methodStr = typeof m === "string" ? m : String(m);
      if (GENERIC_METHOD_PATTERNS.test(methodStr)) {
        addFinding("rb-poor-domain-naming", "Poor Domain Naming", "info", {
          nodeId: node.id,
          name: node.name,
          path: node.path || node.file || node.name,
          message: "Generic method name: \"" + methodStr.slice(0, 50) + (methodStr.length > 50 ? "..." : "") + "\". Use domain-specific names."
        });
      }
    });
  });

  // --- Design pattern rules (DP-*) ---
  var classToFileId = {};
  Object.keys(fileToClassIds).forEach(function (fileId) {
    fileToClassIds[fileId].forEach(function (cid) {
      classToFileId[cid] = Number(fileId);
    });
  });

  // DP-1: Strategy (2+ classes share method name; client imports 2+ of them)
  var strategyMethodNames = ["parse", "execute", "run", "handle", "process"];
  strategyMethodNames.forEach(function (methodName) {
    var classesWithMethod = classNodes.filter(function (node) {
      var names = getNormalizedMethodNames(node);
      return names.indexOf(methodName) !== -1;
    });
    if (classesWithMethod.length < 2) return;
    var fileIdsWithStrategy = {};
    classesWithMethod.forEach(function (c) {
      var fid = classToFileId[c.id];
      if (fid !== undefined) fileIdsWithStrategy[fid] = true;
    });
    var strategyFileIds = Object.keys(fileIdsWithStrategy).map(Number);
    if (strategyFileIds.length < 2) return;
    nodes.filter(isFileNode).forEach(function (client) {
      var imports = 0;
      jsImportEdges.forEach(function (e) {
        if (e.from === client.id && fileIdsWithStrategy[e.to]) imports++;
      });
      if (imports >= 2) {
        addFinding("dp-strategy", "Recommendation: Strategy Pattern", "info", nodeItem(client, classesWithMethod.length + " classes implement " + methodName + "() with no common interface; this file imports 2+ of them. Recommended pattern: Strategy. " + DP_MESSAGES.strategy));
      }
    });
  });

  // DP-2: Factory Method (class has 2+ create/make/build methods)
  classNodes.forEach(function (node) {
    var names = getNormalizedMethodNames(node);
    var createCount = names.filter(function (n) {
      return n.indexOf("create") === 0 || n.indexOf("make") === 0 || n.indexOf("build") === 0;
    }).length;
    if (createCount >= 2) {
      addFinding("dp-factory-method", "Recommendation: Factory Method", "info", nodeItem(node, "Class has " + createCount + " creation methods (create/make/build). " + DP_MESSAGES.factoryMethod));
    }
  });

  // DP-3: Abstract Factory (best-effort: 2+ families with 2+ classes each; client imports 2+ from one family)
  var prefixToClasses = {};
  classNodes.forEach(function (node) {
    var name = node.name || "";
    var match = name.match(/^([A-Z][a-z0-9]+)/);
    if (match) {
      var pre = match[1].toLowerCase();
      if (!prefixToClasses[pre]) prefixToClasses[pre] = [];
      prefixToClasses[pre].push(node);
    }
  });
  var families = Object.keys(prefixToClasses).filter(function (p) { return prefixToClasses[p].length >= 2; });
  if (families.length >= 2) {
    families.forEach(function (prefix) {
      var list = prefixToClasses[prefix];
      var fileIds = {};
      list.forEach(function (c) {
        var fid = classToFileId[c.id];
        if (fid !== undefined) fileIds[fid] = true;
      });
      if (Object.keys(fileIds).length < 2) return;
      nodes.filter(isFileNode).forEach(function (client) {
        var count = 0;
        jsImportEdges.forEach(function (e) {
          if (e.from === client.id && fileIds[e.to]) count++;
        });
        if (count >= 2) {
          addFinding("dp-abstract-factory", "Recommendation: Abstract Factory", "info", nodeItem(client, "Multiple classes with prefix \"" + prefix + "\" imported together; consider a factory for this family. " + DP_MESSAGES.abstractFactory));
        }
      });
    });
  }

  // DP-4: Builder (constructor with 4+ params)
  classNodes.forEach(function (node) {
    if (!node.methods) return;
    node.methods.forEach(function (m) {
      var s = typeof m === "string" ? m : String(m);
      if (/constructor\s*\(/i.test(s) && getMethodParamCount(s) >= 4) {
        addFinding("dp-builder", "Recommendation: Builder Pattern", "info", nodeItem(node, "Constructor has 4+ parameters. " + DP_MESSAGES.builder));
      }
    });
  });

  // DP-5: Singleton / Module (stateless class, high fan-in)
  var singletonFanInThreshold = 3;
  classNodes.forEach(function (node) {
    var props = (node.properties && node.properties.length) || 0;
    if (props > 0) return;
    var fileId = classToFileId[node.id];
    var fanIn = fileId !== undefined ? (incomingJsImport[fileId] || 0) : 0;
    if (fanIn >= singletonFanInThreshold) {
      addFinding("dp-singleton", "Recommendation: Singleton or Module", "info", nodeItem(node, "Stateless class with high fan-in (" + fanIn + "). " + DP_MESSAGES.singleton));
    }
  });

  // DP-6: Facade (dense cluster with no single entry; reuse cluster detection)
  if (fileNodeIds && fileNodeIds.length >= 3) {
    var clusterFileIds = dense && dense.length >= 2 ? dense : [];
    if (clusterFileIds.length >= 2) {
      var anyImportsAll = false;
      nodes.filter(isFileNode).forEach(function (f) {
        var count = 0;
        clusterFileIds.forEach(function (cid) {
          jsImportEdges.forEach(function (e) {
            if (e.from === f.id && e.to === cid) count++;
          });
        });
        if (count >= clusterFileIds.length) anyImportsAll = true;
      });
      if (!anyImportsAll) {
        addFinding("dp-facade", "Recommendation: Facade Pattern", "info", {
          nodeId: null,
          name: null,
          path: null,
          message: "A set of related modules is imported by many clients with no single entry point. " + DP_MESSAGES.facade
        });
      }
    }
  }

  // DP-7: Observer (methods: addListener, removeListener, notify, subscribe, publish, onEvent)
  var observerMethods = ["addlistener", "removelistener", "notify", "onevent", "subscribe", "publish"];
  nodes.forEach(function (node) {
    if (!node.methods || !node.methods.length) return;
    var found = observerMethods.some(function (name) {
      return hasMethodMatching(node, name);
    });
    if (found) {
      addFinding("dp-observer", "Recommendation: Observer Pattern", "info", nodeItem(node, "Methods suggest event/listener usage. " + DP_MESSAGES.observer));
    }
  });

  // DP-8: Command (2+ classes have execute, optionally undo)
  var classesWithExecute = classNodes.filter(function (node) { return hasMethodMatching(node, "execute"); });
  if (classesWithExecute.length >= 2) {
    classesWithExecute.forEach(function (node) {
      addFinding("dp-command", "Recommendation: Command Pattern", "info", nodeItem(node, "Multiple classes have execute(); consider encapsulating as commands. " + DP_MESSAGES.command));
    });
  }

  // DP-9: Template Method - deferred (needs inheritance)
  // DP-10: State (property/method state/mode/status, or class name ending with State)
  nodes.forEach(function (node) {
    var name = (node.name || "").toLowerCase();
    if (name.length >= 5 && name.lastIndexOf("state") === name.length - 5) {
      addFinding("dp-state", "Recommendation: State Pattern", "info", nodeItem(node, "Class name ends with State. " + DP_MESSAGES.state));
      return;
    }
    if (hasPropertyMatching(node, "state") || hasPropertyMatching(node, "mode") || hasPropertyMatching(node, "status")) {
      if (hasMethodMatching(node, "handle")) {
        addFinding("dp-state", "Recommendation: State Pattern", "info", nodeItem(node, "State/mode property with handle methods. " + DP_MESSAGES.state));
      }
    }
  });

  // DP-11: Visitor (2+ classes with accept; 2+ with visit)
  var withAccept = classNodes.filter(function (node) { return hasMethodMatching(node, "accept"); });
  var withVisit = classNodes.filter(function (node) { return hasMethodMatching(node, "visit"); });
  if (withAccept.length >= 2 && withVisit.length >= 2) {
    addFinding("dp-visitor", "Recommendation: Visitor Pattern", "info", {
      nodeId: null,
      name: null,
      path: null,
      message: "Classes have accept() and visit() methods (double-dispatch structure). " + DP_MESSAGES.visitor
    });
  }

  // DP-12: Composite (properties: children/nodes/elements; methods: add, remove, getChild)
  classNodes.forEach(function (node) {
    var hasChildProp = hasPropertyMatching(node, "children") || hasPropertyMatching(node, "nodes") || hasPropertyMatching(node, "elements");
    var hasChildMethods = hasMethodMatching(node, "add") && (hasMethodMatching(node, "remove") || hasMethodMatching(node, "getchild"));
    if (hasChildProp && hasChildMethods) {
      addFinding("dp-composite", "Recommendation: Composite Pattern", "info", nodeItem(node, "Class has child collection and add/remove/getChild. " + DP_MESSAGES.composite));
    }
  });

  // DP-13: Decorator (name contains Decorator, WithLogging, Cached, Wrapper)
  nodes.forEach(function (node) {
    var name = (node.name || "").toLowerCase();
    if (/decorator|withlogging|cached|wrapper/.test(name)) {
      addFinding("dp-decorator", "Recommendation: Decorator Pattern", "info", nodeItem(node, "Naming suggests decorator. " + DP_MESSAGES.decorator));
    }
  });

  // DP-14: Mediator (dense subgraph, no single coordinator)
  if (fileNodeIds && fileNodeIds.length >= 3 && dense && dense.length >= 3) {
    addFinding("dp-mediator", "Recommendation: Mediator Pattern", "info", {
      nodeId: null,
      name: null,
      path: null,
      message: "Dense many-to-many imports with no central coordinator. " + DP_MESSAGES.mediator
    });
  }

  // DP-15: Chain of Responsibility (property next/successor, method handle)
  classNodes.forEach(function (node) {
    if ((hasPropertyMatching(node, "next") || hasPropertyMatching(node, "successor")) && hasMethodMatching(node, "handle")) {
      addFinding("dp-chain-of-responsibility", "Recommendation: Chain of Responsibility", "info", nodeItem(node, "Property next/successor with handle(). " + DP_MESSAGES.chainOfResponsibility));
    }
  });

  // DP-16: Prototype (method clone)
  classNodes.forEach(function (node) {
    if (hasMethodMatching(node, "clone")) {
      addFinding("dp-prototype", "Recommendation: Prototype Pattern", "info", nodeItem(node, "Class has clone(). " + DP_MESSAGES.prototype));
    }
  });

  // DP-17: Flyweight - deferred
  // DP-18: Interpreter (class name *Expression, method interpret)
  classNodes.forEach(function (node) {
    var name = (node.name || "").toLowerCase();
    if (name.indexOf("expression") !== -1 && hasMethodMatching(node, "interpret")) {
      addFinding("dp-interpreter", "Recommendation: Interpreter Pattern", "info", nodeItem(node, "Expression class with interpret(). " + DP_MESSAGES.interpreter));
    }
  });

  // DP-19: Memento (saveState, restoreState, or name Memento)
  nodes.forEach(function (node) {
    var name = (node.name || "").toLowerCase();
    if (name.indexOf("memento") !== -1) {
      addFinding("dp-memento", "Recommendation: Memento Pattern", "info", nodeItem(node, "Naming suggests memento. " + DP_MESSAGES.memento));
      return;
    }
    if (hasMethodMatching(node, "savestate") || hasMethodMatching(node, "restorestate")) {
      addFinding("dp-memento", "Recommendation: Memento Pattern", "info", nodeItem(node, "Methods saveState/restoreState. " + DP_MESSAGES.memento));
    }
  });

  // DP-20: Adapter (name Adapter or Wrapper)
  nodes.forEach(function (node) {
    var name = (node.name || "").toLowerCase();
    if (name.indexOf("adapter") !== -1 || name.indexOf("wrapper") !== -1) {
      addFinding("dp-adapter", "Recommendation: Adapter Pattern", "info", nodeItem(node, "Naming suggests adapter. " + DP_MESSAGES.adapter));
    }
  });

  return { recommendations: recommendations };
}

/**
 * Format recommendations as Markdown.
 */
function formatMarkdown(result) {
  var lines = [];
  lines.push("# Wavi static analysis recommendations");
  lines.push("");
  var total = 0;
  result.recommendations.forEach(function (r) { total += r.items.length; });
  lines.push("Summary: " + total + " finding(s) across " + result.recommendations.length + " rule(s).");
  lines.push("");
  result.recommendations.forEach(function (rec) {
    lines.push("## " + rec.title);
    lines.push("");
    rec.items.forEach(function (item) {
      if (item.path) {
        lines.push("- **" + (item.name || item.path) + "**");
        lines.push("  - " + item.message);
        if (item.path !== item.name) lines.push("  - Path: `" + item.path + "`");
      } else {
        lines.push("- " + item.message);
      }
      lines.push("");
    });
  });
  return lines.join("\n");
}

/**
 * Run the recommendation engine: load graph from outDir, run rules, write recommendation.md.
 * @param {Object} options - outDir (required), plus optional thresholds (entryBasenames, filePropertyCountLimit, etc.)
 * @returns {Promise<void>}
 */
function run(options) {
  var outDir = options.outDir;
  if (!outDir) return Promise.reject(new Error("recommendationEngine.run: options.outDir is required"));
  var graphData = loadGraph(outDir);
  var indexes = buildIndexes(graphData.nodes, graphData.edges);
  var result = runRules(indexes, options);

  if (options.runSourceCodeRules === true && graphData.nodes && graphData.nodes.length) {
    var jsPaths = [];
    graphData.nodes.forEach(function (node) {
      if (node.type === "js" && (node.path || node.name)) {
        var p = node.path || node.name;
        if (typeof p === "string" && p.length > 0) jsPaths.push(p);
      }
    });
    if (jsPaths.length > 0) {
      var sourceResult = sourceCodeRules.runSourceCodeRules(jsPaths, options);
      if (sourceResult.recommendations && sourceResult.recommendations.length) {
        result.recommendations = result.recommendations.concat(sourceResult.recommendations);
      }
    }
  }

  var markdown = formatMarkdown(result);
  var outputPath = path.join(outDir, "recommendation.md");
  return new Promise(function (resolve, reject) {
    fs.writeFile(outputPath, markdown, "utf8", function (err) {
      if (err) reject(err);
      else {
        console.log("Recommendations written to " + outputPath);
        resolve();
      }
    });
  });
}

module.exports = {
  run: run,
  loadGraph: loadGraph,
  buildIndexes: buildIndexes,
  runRules: runRules,
  formatMarkdown: formatMarkdown
};
