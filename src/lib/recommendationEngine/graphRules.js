"use strict";
var path = require("path");

/**
 * Run graph-structure rules (1-13): dead code, god file, hub, cyclic, orphan, data class, utility class, bloated file, long method names, inconsistent naming, isolated module, dense cluster.
 */
function runGraphRules(ctx) {
  var indexes = ctx.indexes;
  var opts = ctx.opts;
  var addFinding = ctx.addFinding;
  var nodeItem = ctx.nodeItem;
  var helpers = ctx.helpers;

  var nodeById = indexes.nodeById;
  var incomingJsImport = indexes.incomingJsImport;
  var outgoingJsImport = indexes.outgoingJsImport;
  var jsImportEdges = indexes.jsImportEdges;
  var compositionTo = indexes.compositionTo;
  var fileToClassIds = indexes.fileToClassIds;
  var nodes = indexes.nodes;

  var entryBasenames = opts.entryBasenames;
  var entryPaths = opts.entryPaths || [];
  var filePropertyCountLimit = opts.filePropertyCountLimit;
  var fileFanOutLimit = opts.fileFanOutLimit;
  var fileMethodCountLimit = opts.fileMethodCountLimit;
  var hubFanInLimit = opts.hubFanInLimit;
  var hubFanOutLimit = opts.hubFanOutLimit;
  var classMethodLimit = opts.classMethodLimit;
  var classPropertyLimit = opts.classPropertyLimit;
  var longMethodNameLength = opts.longMethodNameLength;

  var isFileNode = helpers.isFileNode;
  var isClassNode = helpers.isClassNode;
  var isEntry = helpers.isEntry;
  var getNamingStyle = helpers.getNamingStyle;
  var tarjanSCC = helpers.tarjanSCC;

  nodes.forEach(function (node) {
    if (!isFileNode(node)) return;
    if (incomingJsImport[node.id] !== 0) return;
    if (isEntry(node, entryBasenames, entryPaths)) return;
    // Declaration files are read by TypeScript users through "types", not imported by code.
    if (/\.d\.[cm]?ts$/i.test(node.path || node.name || "")) return;
    addFinding("dead-code", "Dead Code", "high", nodeItem(node, "No incoming imports and not an entry point. Remove if truly dead or document its purpose."));
  });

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

  nodes.forEach(function (node) {
    var in_ = incomingJsImport[node.id] || 0;
    var out = outgoingJsImport[node.id] || 0;
    if (in_ > hubFanInLimit && out > hubFanOutLimit) {
      addFinding("hub", "Hub (High Fan-In + Fan-Out)", "medium", nodeItem(node, "High fan-in (" + in_ + ") and fan-out (" + out + "). Introduce abstractions or split."));
    }
  });

  // Tarjan works on numeric indices 0..N-1; node ids are stable strings now
  // (see stableId.js), so translate the import edges to indices and the
  // resulting components back to node ids.
  var indexOfId = {};
  nodes.forEach(function (n, i) { indexOfId[n.id] = i; });
  var indexedEdges = jsImportEdges
    .filter(function (e) { return indexOfId[e.from] !== undefined && indexOfId[e.to] !== undefined; })
    .map(function (e) { return { from: indexOfId[e.from], to: indexOfId[e.to] }; });
  var sccs = tarjanSCC(nodes.length, indexedEdges);
  sccs.forEach(function (scc) {
    if (scc.length <= 1) return;
    var names = scc.map(function (i) {
      var id = nodes[i].id;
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

  nodes.forEach(function (node) {
    if (!isClassNode(node)) return;
    if (compositionTo[node.id]) return;
    addFinding("orphan-class", "Orphan Class", "medium", nodeItem(node, "No file defines this class (no incoming composition). Verify or remove."));
  });

  nodes.forEach(function (node) {
    if (!isClassNode(node)) return;
    var props = (node.properties && node.properties.length) || 0;
    var methods = (node.methods && node.methods.length) || 0;
    if (props > 0 && methods === 0) {
      addFinding("data-class", "Data Class", "info", nodeItem(node, "Properties but no methods. Move behavior into class or use plain data structure."));
    }
  });

  nodes.forEach(function (node) {
    if (!isClassNode(node)) return;
    var methods = (node.methods && node.methods.length) || 0;
    var props = (node.properties && node.properties.length) || 0;
    if (methods > 0 && props === 0) {
      addFinding("utility-class", "Utility Class (Stateless)", "info", nodeItem(node, "Methods but no properties. Consider converting to module with exported functions."));
    }
  });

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

  nodes.forEach(function (node) {
    if (!isFileNode(node)) return;
    if ((outgoingJsImport[node.id] || 0) !== 0) return;
    if (isEntry(node, entryBasenames, entryPaths)) return;
    if (/\.d\.[cm]?ts$/i.test(node.path || node.name || "")) return;
    addFinding("isolated-module", "Isolated Module (No Dependencies)", "info", nodeItem(node, "Zero outgoing imports and not entry. Evaluate if needed or extract as library."));
  });

  var jsImportGraph = {};
  jsImportEdges.forEach(function (e) {
    if (!jsImportGraph[e.from]) jsImportGraph[e.from] = [];
    jsImportGraph[e.from].push(e.to);
  });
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
}

module.exports = { runGraphRules: runGraphRules };
