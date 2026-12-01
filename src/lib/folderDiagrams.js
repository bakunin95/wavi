"use strict";
// One Mermaid diagram per folder. Each diagram holds a set of classes (a folder, or a community inside a large
// folder) plus their direct neighbours outside that set, so dependencies stay visible.
// Large folders are split into communities of classes that import each other (see communities.js).
var fs = require("fs");
var path = require("path");
var graph = require("./graph");
var communities = require("./communities");

/** A folder with more classes than this is split by communities instead of drawn as one diagram. */
var SPLIT_LIMIT = 40;
/** Communities smaller than this are merged into one "rest" diagram. */
var MIN_COMMUNITY = 3;

/** File name for a folder's diagram: "lib/router" -> "lib__router.mmd", the analysed root -> "_root.mmd". */
function fileNameFor(folder) {
  if (!folder) return "_root.mmd";
  return folder.replace(/[^A-Za-z0-9]+/g, "__") + ".mmd";
}

/**
 * Build the diagram text for a set of classes.
 * @param {Object<string, boolean>} inside - Keys of the classes in the diagram
 * @param {Array} classes - Canonical classes
 * @param {Array} relations - Canonical relations
 * @param {Object} options - Passed to graph.createMermaid
 */
function diagramFor(inside, classes, relations, options) {
  var keep = Object.assign({}, inside);
  var kept = [];
  relations.forEach(function (rel) {
    if (inside[String(rel.from)] || inside[String(rel.to)]) {
      keep[String(rel.from)] = true;
      keep[String(rel.to)] = true;
      kept.push(rel);
    }
  });
  var subset = classes.filter(function (cls) { return keep[String(cls.key)]; });
  return graph.createMermaid(options, subset, kept);
}

function baseNameOf(cls) {
  var file = String(cls.file || cls.name || "").replace(/\\/g, "/");
  return path.posix.basename(file).replace(/\.[^.]*$/, "").replace(/^_+/, "").replace(/[^A-Za-z0-9]+/g, "_") || "class";
}

/**
 * Plan the diagrams for one folder: a list of { suffix, inside } where suffix is "" for a small folder,
 * or the community's hub file name for a split folder.
 */
function planFolder(folder, folderClasses, relations) {
  if (folderClasses.length <= SPLIT_LIMIT) {
    var all = {};
    folderClasses.forEach(function (cls) { all[String(cls.key)] = true; });
    return [{ suffix: "", inside: all }];
  }
  // Barrel files (index.*) re-export the whole folder, so they would join every community. They get a diagram of their own.
  var barrels = {};
  var ids = {};
  var nodes = [];
  folderClasses.forEach(function (cls) {
    var base = path.posix.basename(String(cls.file || cls.name || "").replace(/\\/g, "/"));
    if (/^index\.[^.]*$/.test(base)) {
      barrels[String(cls.key)] = true;
      return;
    }
    ids[String(cls.key)] = true;
    nodes.push({ id: cls.key, sort: String(cls.file || cls.name || "") + "\u0000" + String(cls.key) });
  });
  var edges = relations.filter(function (rel) { return ids[String(rel.from)] && ids[String(rel.to)]; });
  var com = communities.detectCommunities(nodes, edges);
  var groups = communities.groupCommunities(com, nodes, edges);

  var plan = [];
  var rest = {};
  var hasRest = false;
  var byKey = {};
  folderClasses.forEach(function (cls) { byKey[String(cls.key)] = cls; });
  groups.forEach(function (group) {
    if (group.members.length < MIN_COMMUNITY) {
      group.members.forEach(function (m) { rest[m] = true; });
      hasRest = true;
      return;
    }
    var inside = {};
    group.members.forEach(function (m) { inside[m] = true; });
    plan.push({ suffix: baseNameOf(byKey[group.hub]), inside: inside });
  });
  if (hasRest) plan.push({ suffix: "rest", inside: rest });
  if (Object.keys(barrels).length) plan.push({ suffix: "index", inside: barrels });
  return plan;
}

/**
 * Write the per-folder diagrams into outDir/<baseName>-folders/. Returns the written paths.
 */
function writeFolderDiagrams(options, outDir, baseName, classes, relations) {
  var byFolder = {};
  classes.forEach(function (cls) {
    var f = graph.folderOf(cls);
    (byFolder[f] = byFolder[f] || []).push(cls);
  });
  var dir = path.join(outDir, baseName.replace(/\.mmd$/i, "") + "-folders");
  fs.mkdirSync(dir, { recursive: true });
  var written = [];
  var split = [];
  Object.keys(byFolder).sort().forEach(function (folder) {
    var plan = planFolder(folder, byFolder[folder], relations);
    if (plan.length > 1 || (plan.length === 1 && plan[0].suffix !== "")) split.push(folder);
    var used = {};
    plan.forEach(function (item) {
      var stem = fileNameFor(folder).replace(/\.mmd$/, "");
      if (item.suffix) stem = stem + "__" + item.suffix;
      var name = stem;
      for (var n = 2; used[name]; n++) name = stem + "_" + n;
      used[name] = true;
      var file = path.join(dir, name + ".mmd");
      fs.writeFileSync(file, diagramFor(item.inside, classes, relations, options) + "\n", "utf8");
      written.push(file);
    });
  });
  console.log("Per-folder diagrams written to " + dir + " (" + written.length + " files" +
    (split.length ? "; split by communities: " + split.join(", ") : "") + ")");
  return written;
}

module.exports = {
  writeFolderDiagrams: writeFolderDiagrams,
  planFolder: planFolder,
  fileNameFor: fileNameFor,
  SPLIT_LIMIT: SPLIT_LIMIT
};
