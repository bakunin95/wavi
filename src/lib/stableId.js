"use strict";
// Stable identities for the machine-readable graph (wavi-graph.json).
//
// The old ids were positional: node 0, 1, 2... handed out after a content
// sort, and edge "e0", "e1"... in output order. Add one file at the top of
// the sort and every id after it changed, so no diff between two runs meant
// anything. These ids are derived from what the thing *is*, so they survive
// additions, deletions and reordering:
//   file node:   file:<relative path>              e.g. file:src/pages/home.js
//   member:      file:<path>#<type>:<name>        e.g. file:src/db.js#function:query
//   edge:        <from id> > <to id> : <relationship> [: <label>]
// A member id with no name (anonymous) falls back to its numeric key, so it
// is still unique within a run; collisions between two identical member ids
// get a ~2, ~3 suffix in sorted order (see canonical.js).

function clean(value) {
  return String(value == null ? "" : value).replace(/\\/g, "/");
}

/** Stable id for one class, before collision disambiguation. */
function stableId(cls) {
  var file = clean(cls.file || cls.name || "");
  // A file-level class is the file itself. A member with no name still gets
  // a member id (type with an empty name); the collision suffix in
  // canonical.js keeps two of them apart.
  if (cls.is_global === true || cls.name === file) {
    return "file:" + file;
  }
  var type = clean(cls.type || "member").toLowerCase();
  var name = clean(cls.name);
  return "file:" + file + "#" + type + ":" + name;
}

/** Stable id for a node read back from a wavi-graph.json (old or new). */
function stableIdForNode(node) {
  if (typeof node.id === "string" && node.id.indexOf("file:") === 0) return node.id;
  return stableId({
    file: node.file || node.path || "",
    name: node.name || "",
    type: node.type || "",
    is_global: node.isGlobal === true
  });
}

function stableEdgeId(fromId, toId, relationship, label) {
  var id = fromId + ">" + toId + ":" + (relationship || "");
  if (label != null && label !== "" && label !== relationship) id += ":" + label;
  return id;
}

module.exports = {
  stableId: stableId,
  stableIdForNode: stableIdForNode,
  stableEdgeId: stableEdgeId
};
