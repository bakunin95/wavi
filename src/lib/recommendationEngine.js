"use strict";
var path = require("path");
var fs = require("fs");
var _ = require("underscore")._;
var sourceCodeRules = require("./sourceCodeRules");
var constants = require("./recommendationEngine/constants");
var helpers = require("./recommendationEngine/helpers");
var graphRules = require("./recommendationEngine/graphRules");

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
    // A <script src> in HTML is a reference to a JS file just like an import.
    if (e.relationship === "jsImport" || e.relationship === "htmlToJs") {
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
 * Run all graph-based rules and architecture rules. Returns { recommendations: [...] }.
 */
function runRules(indexes, options) {
  var opts = options || {};
  var c = constants;
  var entryBasenames = opts.entryBasenames || c.DEFAULT_ENTRY_BASENAMES;
  var entryPaths = opts.entryPaths || [];
  var filePropertyCountLimit = opts.filePropertyCountLimit !== undefined ? opts.filePropertyCountLimit : c.DEFAULT_FILE_PROPERTY_COUNT_LIMIT;
  var fileFanOutLimit = opts.fileFanOutLimit !== undefined ? opts.fileFanOutLimit : c.DEFAULT_FILE_FAN_OUT_LIMIT;
  var fileMethodCountLimit = opts.fileMethodCountLimit !== undefined ? opts.fileMethodCountLimit : c.DEFAULT_FILE_METHOD_COUNT_LIMIT;
  var hubFanInLimit = opts.hubFanInLimit !== undefined ? opts.hubFanInLimit : c.DEFAULT_HUB_FAN_IN_LIMIT;
  var hubFanOutLimit = opts.hubFanOutLimit !== undefined ? opts.hubFanOutLimit : c.DEFAULT_HUB_FAN_OUT_LIMIT;
  var classMethodLimit = opts.classMethodLimit !== undefined ? opts.classMethodLimit : c.DEFAULT_CLASS_METHOD_LIMIT;
  var classPropertyLimit = opts.classPropertyLimit !== undefined ? opts.classPropertyLimit : c.DEFAULT_CLASS_PROPERTY_LIMIT;
  var longMethodNameLength = opts.longMethodNameLength !== undefined ? opts.longMethodNameLength : c.DEFAULT_LONG_METHOD_NAME_LENGTH;
  var maxDependencyChainDepth = opts.maxDependencyChainDepth !== undefined ? opts.maxDependencyChainDepth : c.DEFAULT_MAX_DEPENDENCY_CHAIN_DEPTH;
  var utilityClassCountLimit = opts.utilityClassCountLimit !== undefined ? opts.utilityClassCountLimit : c.DEFAULT_UTILITY_CLASS_COUNT_LIMIT;
  var minRepeatedPropertySetSize = opts.minRepeatedPropertySetSize !== undefined ? opts.minRepeatedPropertySetSize : c.DEFAULT_MIN_REPEATED_PROPERTY_SET_SIZE;
  var layerNames = opts.layerNames || c.DEFAULT_LAYER_NAMES;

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

  var optsForRules = {
    entryBasenames: entryBasenames,
    entryPaths: entryPaths,
    filePropertyCountLimit: filePropertyCountLimit,
    fileFanOutLimit: fileFanOutLimit,
    fileMethodCountLimit: fileMethodCountLimit,
    hubFanInLimit: hubFanInLimit,
    hubFanOutLimit: hubFanOutLimit,
    classMethodLimit: classMethodLimit,
    classPropertyLimit: classPropertyLimit,
    longMethodNameLength: longMethodNameLength
  };
  graphRules.runGraphRules({ indexes: indexes, opts: optsForRules, addFinding: addFinding, nodeItem: nodeItem, helpers: helpers });

  var jsImportGraph = {};
  jsImportEdges.forEach(function (e) {
    if (!jsImportGraph[e.from]) jsImportGraph[e.from] = [];
    jsImportGraph[e.from].push(e.to);
  });
  var nodeIds = Object.keys(nodeById).map(Number);
  var fileNodeIds = nodes.filter(helpers.isFileNode).map(function (n) { return n.id; });
  var dense = [];
  if (fileNodeIds.length >= 2) {
    var internalEdgeCount = {};
    fileNodeIds.forEach(function (id) { internalEdgeCount[id] = 0; });
    var externalEdgeCount = {};
    fileNodeIds.forEach(function (id) { externalEdgeCount[id] = 0; });
    jsImportEdges.forEach(function (e) {
      var fromFile = helpers.isFileNode(nodeById[e.from]);
      var toFile = helpers.isFileNode(nodeById[e.to]);
      if (fromFile && toFile) {
        internalEdgeCount[e.from] = (internalEdgeCount[e.from] || 0) + 1;
      }
      if (fromFile) externalEdgeCount[e.from] = (externalEdgeCount[e.from] || 0) + 1;
    });
    dense = fileNodeIds.filter(function (id) {
      var internal = internalEdgeCount[id] || 0;
      var external = externalEdgeCount[id] || 0;
      return internal >= 2 && external <= 5;
    });
  }

  var isFileNode = helpers.isFileNode;
  var isClassNode = helpers.isClassNode;
  var isEntry = helpers.isEntry;
  var getLayer = helpers.getLayer;
  var getMethodDomainGroup = helpers.getMethodDomainGroup;
  var looksLikeDomainNode = helpers.looksLikeDomainNode;
  var looksLikeInfrastructure = helpers.looksLikeInfrastructure;
  var getNamePrefix = helpers.getNamePrefix;
  var getRoleSuffix = helpers.getRoleSuffix;
  var getPathDomain = helpers.getPathDomain;
  var getPathLayer = helpers.getPathLayer;
  var countConceptGroups = helpers.countConceptGroups;
  var normalizeMethodName = helpers.normalizeMethodName;
  var getMethodParamCount = helpers.getMethodParamCount;
  var hasMethodMatching = helpers.hasMethodMatching;
  var hasPropertyMatching = helpers.hasPropertyMatching;
  var getNormalizedMethodNames = helpers.getNormalizedMethodNames;
  var tarjanSCC = helpers.tarjanSCC;
  var getNamingStyle = helpers.getNamingStyle;
  var DOMAIN_LAYER_SEGMENTS = constants.DOMAIN_LAYER_SEGMENTS;
  var GENERIC_METHOD_PATTERNS = constants.GENERIC_METHOD_PATTERNS;
  var DP_MESSAGES = constants.DP_MESSAGES;

  // --- AC-2: Too Many Layers (max dependency chain depth) ---
  var entryIds = nodes.filter(function (n) { return isFileNode(n) && isEntry(n, entryBasenames, entryPaths); }).map(function (n) { return n.id; });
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
        // First visit wins (breadth-first): each file gets its distance from the nearest entry. Relaxing to the
        // longest path would never end on an import cycle.
        if (depth[v] === -1) {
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
    var fromLayer = getLayer(fromNode.path || fromNode.name, layerNames);
    var toLayer = getLayer(toNode.path || toNode.name, layerNames);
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
    var fromLayer = getLayer(fromNode.path || fromNode.name, layerNames);
    var toLayer = getLayer(toNode.path || toNode.name, layerNames);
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
  // Tarjan works on numeric indices 0..N-1; node ids are stable strings now
  // (see stableId.js), so translate the import edges to indices and the
  // resulting components back to node ids.
  var indexOfIdRb9 = {};
  nodes.forEach(function (n, i) { indexOfIdRb9[n.id] = i; });
  var indexedEdgesRb9 = jsImportEdges
    .filter(function (e) { return indexOfIdRb9[e.from] !== undefined && indexOfIdRb9[e.to] !== undefined; })
    .map(function (e) { return { from: indexOfIdRb9[e.from], to: indexOfIdRb9[e.to] }; });
  var sccsForRb9 = tarjanSCC(nodes.length, indexedEdgesRb9)
    .map(function (scc) { return scc.map(function (i) { return nodes[i].id; }); });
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
function runRecommendations(options) {
  var outDir = options.outDir;
  if (!outDir) return Promise.reject(new Error("recommendationEngine.runRecommendations: options.outDir is required"));
  var graphData = loadGraph(outDir);
  var indexes = buildIndexes(graphData.nodes, graphData.edges);
  var result = runRules(indexes, options);

  var runSourceCode = options.runSourceCodeRules !== false;
  if (runSourceCode && graphData.nodes && graphData.nodes.length) {
    var scriptTypes = { js: true, ts: true, tsx: true, jsx: true };
    var jsPaths = [];
    graphData.nodes.forEach(function (node) {
      if (scriptTypes[node.type] && (node.path || node.name)) {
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
  runRecommendations: runRecommendations,
  loadGraph: loadGraph,
  buildIndexes: buildIndexes,
  runRules: runRules,
  formatMarkdown: formatMarkdown
};
