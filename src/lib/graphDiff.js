"use strict";
// Semantic diff between two wavi-graph.json files.
//
// This is only possible because node and edge ids are stable (see
// stableId.js): an id means the same thing in both graphs, so a set
// difference is a real change, not renumbering noise. Old graphs with
// positional numeric ids still work — their ids are recomputed from
// file/name/type on load.
//
// What counts as a change:
//   - a file added or removed (a file-level node appearing or disappearing)
//   - an edge added or removed (a real reference between two files/members)
//   - a capability added or removed on a file that exists in both graphs
//     (a new network call, a new storage key, a new route — the behaviour
//     the friend's note calls the "semantic" part). A capability moving
//     lines does not count: the line is not part of its identity here.

var fs = require("fs");
var stableIdForNode = require("./stableId").stableIdForNode;
var stableEdgeId = require("./stableId").stableEdgeId;
var edgeLabel = require("./architectureView").edgeLabel;

function capKey(cap) {
  return [cap.kind || "", cap.name || "", cap.detail || ""].join("\u0000");
}

function capText(cap) {
  var text = cap.kind || "";
  if (cap.name) text += " " + cap.name;
  if (cap.detail) text += " — " + cap.detail;
  return text;
}

/** Node label for display: a file node shows its path, a member shows file#name. */
function labelOf(node) {
  if (!node) return "?";
  if (node.isGlobal) return node.path || node.file || node.name || String(node.id);
  var file = node.file || node.path || "";
  return file + "#" + (node.name || node.type || String(node.id));
}

function fileOf(node) {
  if (!node) return "";
  return node.file || node.path || node.name || "";
}

/**
 * Load and normalise a wavi-graph.json.
 * @returns {{ nodes: Object, edges: Array, schemaVersion: (number|null) }}
 * nodes maps stable id -> node; edges carry stable from/to.
 */
function loadGraph(filePath) {
  var raw;
  try {
    raw = JSON.parse(fs.readFileSync(filePath, "utf8"));
  } catch (err) {
    throw new Error("wavi diff: cannot read " + filePath + ": " + err.message);
  }
  var nodes = {};
  (raw.nodes || []).forEach(function (node) {
    var id = stableIdForNode(node);
    nodes[id] = {
      id: id,
      name: node.name || "",
      type: node.type || "",
      file: node.file || node.path || "",
      path: node.path || node.file || node.name || "",
      isGlobal: node.isGlobal === true,
      capabilities: node.capabilities || [],
      // Kept for readers that want member detail (MCP get_file_context);
      // the diff itself ignores them.
      properties: node.properties || [],
      methods: node.methods || [],
      summary: node.summary || ""
    };
  });
  var edges = (raw.edges || []).map(function (edge) {
    // Old graphs stored numeric from/to; resolve them through the node list.
    var from = typeof edge.from === "number" ? nodeIdByKey(raw.nodes, edge.from) : edge.from;
    var to = typeof edge.to === "number" ? nodeIdByKey(raw.nodes, edge.to) : edge.to;
    var label = edge.label != null ? edge.label : edge.relationship;
    return {
      id: stableEdgeId(from, to, edge.relationship, label),
      from: from,
      to: to,
      relationship: edge.relationship,
      label: label
    };
  });
  return { nodes: nodes, edges: edges, schemaVersion: raw.schemaVersion || null };
}

function nodeIdByKey(rawNodes, key) {
  var list = rawNodes || [];
  for (var i = 0; i < list.length; i++) {
    if (list[i].key === key) return stableIdForNode(list[i]);
  }
  // Old graphs without `key`: fall back to position.
  if (list[key]) return stableIdForNode(list[key]);
  return String(key);
}

function diffGraphs(oldGraph, newGraph) {
  var oldNodes = oldGraph.nodes;
  var newNodes = newGraph.nodes;

  function isFile(node) { return node && node.isGlobal; }

  var addedFiles = [];
  var removedFiles = [];
  Object.keys(newNodes).forEach(function (id) {
    if (isFile(newNodes[id]) && !oldNodes[id]) addedFiles.push(newNodes[id]);
  });
  Object.keys(oldNodes).forEach(function (id) {
    if (isFile(oldNodes[id]) && !newNodes[id]) removedFiles.push(oldNodes[id]);
  });

  var oldEdgeIds = {};
  oldGraph.edges.forEach(function (e) { oldEdgeIds[e.id] = e; });
  var newEdgeIds = {};
  newGraph.edges.forEach(function (e) { newEdgeIds[e.id] = e; });
  var addedEdges = newGraph.edges.filter(function (e) { return !oldEdgeIds[e.id]; });
  var removedEdges = oldGraph.edges.filter(function (e) { return !newEdgeIds[e.id]; });

  // Behaviour changes on files present in both graphs.
  var capabilityChanges = [];
  Object.keys(newNodes).forEach(function (id) {
    var after = newNodes[id];
    var before = oldNodes[id];
    if (!before || !isFile(after)) return;
    var beforeCaps = {};
    (before.capabilities || []).forEach(function (c) { beforeCaps[capKey(c)] = c; });
    var afterCaps = {};
    (after.capabilities || []).forEach(function (c) { afterCaps[capKey(c)] = c; });
    var added = Object.keys(afterCaps).filter(function (k) { return !beforeCaps[k]; }).map(function (k) { return afterCaps[k]; });
    var removed = Object.keys(beforeCaps).filter(function (k) { return !afterCaps[k]; }).map(function (k) { return beforeCaps[k]; });
    if (added.length || removed.length) {
      capabilityChanges.push({ file: fileOf(after), node: after, added: added, removed: removed });
    }
  });

  function byPath(a, b) {
    var pa = (a.path || a.file || ""), pb = (b.path || b.file || "");
    return pa < pb ? -1 : pa > pb ? 1 : 0;
  }
  addedFiles.sort(byPath);
  removedFiles.sort(byPath);
  capabilityChanges.sort(function (a, b) { return a.file < b.file ? -1 : a.file > b.file ? 1 : 0; });

  return {
    addedFiles: addedFiles,
    removedFiles: removedFiles,
    addedEdges: addedEdges,
    removedEdges: removedEdges,
    capabilityChanges: capabilityChanges
  };
}

function edgeText(edge, graph) {
  var from = labelOf(graph.nodes[edge.from]);
  var to = labelOf(graph.nodes[edge.to]);
  return from + " " + edgeLabel(edge.relationship) + " " + to +
    (edge.label && edge.label !== edge.relationship ? " (" + edge.label + ")" : "");
}

/** Human-readable summary, counts first, then the changes. */
function formatDiff(diff, oldGraph, newGraph) {
  var lines = [];
  var total = diff.addedFiles.length + diff.removedFiles.length +
    diff.addedEdges.length + diff.removedEdges.length +
    diff.capabilityChanges.reduce(function (n, c) { return n + c.added.length + c.removed.length; }, 0);
  if (total === 0) {
    return "No architecture changes.";
  }
  lines.push(total + " architecture change" + (total === 1 ? "" : "s") + ": " +
    diff.addedFiles.length + " file(s) added, " + diff.removedFiles.length + " removed, " +
    diff.addedEdges.length + " edge(s) added, " + diff.removedEdges.length + " removed, " +
    diff.capabilityChanges.reduce(function (n, c) { return n + c.added.length + c.removed.length; }, 0) + " behaviour change(s).");
  diff.addedFiles.forEach(function (n) { lines.push("+ file " + labelOf(n)); });
  diff.removedFiles.forEach(function (n) { lines.push("- file " + labelOf(n)); });
  diff.addedEdges.forEach(function (e) { lines.push("+ " + edgeText(e, newGraph)); });
  diff.removedEdges.forEach(function (e) { lines.push("- " + edgeText(e, oldGraph)); });
  diff.capabilityChanges.forEach(function (change) {
    change.added.forEach(function (c) { lines.push("+ " + change.file + " now " + capText(c)); });
    change.removed.forEach(function (c) { lines.push("- " + change.file + " no longer " + capText(c)); });
  });
  return lines.join("\n");
}

module.exports = {
  loadGraph: loadGraph,
  diffGraphs: diffGraphs,
  formatDiff: formatDiff,
  labelOf: labelOf,
  capKey: capKey
};
