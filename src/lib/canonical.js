"use strict";
// Makes the model independent of parse order and of the machine it ran on.
// Every output (Mermaid, data.json, relations.json, wavi-graph.json, recommendations) is written from
// the canonical form: paths relative to the analysed folder, classes sorted by content and renumbered,
// relations sorted and remapped to the new keys.
//
// Renumbering is for internal mapping only. The public identity of a class is
// its stable id (see stableId.js): derived from its file and name, so it
// survives additions, deletions and reordering, and a diff between two runs
// means something. Two classes with the same stable id (e.g. two identical
// anonymous members in one file) get a ~2, ~3 suffix in sorted order.

/**
 * Make a path relative to the analysed folder. Values outside the folder are returned unchanged.
 * @param {string} value
 * @param {string} rootFolder
 * @returns {string}
 */
function relativize(value, rootFolder) {
  if (!rootFolder || typeof value !== "string") return value;
  var root = String(rootFolder).replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase() + "/";
  if (value.replace(/\\/g, "/").toLowerCase().indexOf(root) !== 0) return value;
  return value.replace(/\\/g, "/").slice(root.length);
}

function compareStrings(a, b) {
  a = a == null ? "" : String(a);
  b = b == null ? "" : String(b);
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Content-based sort key. Two classes with the same key have the same content. */
function contentKey(cls) {
  return [cls.file || "", cls.name || "", cls.type || "", cls.is_global ? "0" : "1",
    JSON.stringify([cls.properties || [], cls.methods || [], cls.capabilities || []])].join("\u0000");
}

/**
 * @param {Array} classes - Flat classes from the model (absolute names allowed)
 * @param {Array} relations - Edges with keys from the same model
 * @param {string} [rootFolder] - Analysed folder
 * @returns {{ classes: Array, relations: Array }}
 */
var stableId = require("./stableId").stableId;

function canonicalize(classes, relations, rootFolder) {
  var entries = classes.map(function (cls) {
    var copy = Object.assign({}, cls, {
      // displayName keeps the file's real casing; name is lower-cased on Windows for matching.
      name: relativize(cls.displayName || cls.name, rootFolder),
      file: relativize(cls.file, rootFolder)
    });
    return { cls: copy, oldKey: String(cls.key), sort: contentKey(copy) };
  });

  entries.sort(function (a, b) {
    return compareStrings(a.sort, b.sort) || compareStrings(a.oldKey, b.oldKey);
  });

  // Stable ids, with a deterministic suffix when two classes collide
  // (identical anonymous members in one file). The suffix follows sorted
  // order, so it is the same on every run.
  var seenIds = {};
  entries.forEach(function (entry) {
    var base = stableId(entry.cls);
    if (seenIds[base] === undefined) {
      seenIds[base] = 0;
      entry.cls.id = base;
    } else {
      seenIds[base] += 1;
      entry.cls.id = base + "~" + (seenIds[base] + 1);
    }
  });

  // Cluster labels (one per file) are handed out in scan order, so renumber them by sorted file path.
  var fileOrder = [];
  var clusterOf = {};
  entries.forEach(function (entry) {
    var owner = entry.cls.file || entry.cls.name || "";
    if (clusterOf[owner] === undefined) {
      clusterOf[owner] = null;
      fileOrder.push(owner);
    }
  });
  fileOrder.sort(compareStrings).forEach(function (owner, i) {
    clusterOf[owner] = "cluster_" + i;
  });

  var keyMap = {};
  var outClasses = entries.map(function (entry, i) {
    keyMap[entry.oldKey] = i;
    var owner = entry.cls.file || entry.cls.name || "";
    return Object.assign(entry.cls, { key: i, cluster: clusterOf[owner] });
  });

  var outRelations = (relations || [])
    .filter(function (rel) { return keyMap[String(rel.from)] !== undefined && keyMap[String(rel.to)] !== undefined; })
    .map(function (rel) {
      return Object.assign({}, rel, { from: keyMap[String(rel.from)], to: keyMap[String(rel.to)] });
    });

  outRelations.sort(function (a, b) {
    return a.from - b.from || a.to - b.to ||
      compareStrings(a.relationship, b.relationship) || compareStrings(a.label, b.label);
  });

  return { classes: outClasses, relations: outRelations };
}

module.exports = { canonicalize: canonicalize, relativize: relativize };
