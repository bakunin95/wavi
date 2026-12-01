"use strict";
// One Mermaid diagram per folder. Each diagram holds the classes of that folder plus their direct
// neighbours in other folders (drawn as boxes in their own namespaces), so a folder's dependencies stay visible.
var fs = require("fs");
var path = require("path");
var graph = require("./graph");

/** File name for a folder's diagram: "lib/router" -> "lib__router.mmd", the analysed root -> "_root.mmd". */
function fileNameFor(folder) {
  if (!folder) return "_root.mmd";
  return folder.replace(/[^A-Za-z0-9]+/g, "__") + ".mmd";
}

/**
 * Build the diagram text for one folder.
 * @param {string} folder - Folder ("" for the analysed root)
 * @param {Array} classes - Canonical classes
 * @param {Array} relations - Canonical relations
 * @param {Object} options - Passed to graph.createMermaid
 */
function folderDiagram(folder, classes, relations, options) {
  var inFolder = {};
  classes.forEach(function (cls) {
    if (graph.folderOf(cls) === folder) inFolder[cls.key] = true;
  });
  var keep = Object.assign({}, inFolder);
  var kept = [];
  relations.forEach(function (rel) {
    if (inFolder[rel.from] || inFolder[rel.to]) {
      keep[rel.from] = true;
      keep[rel.to] = true;
      kept.push(rel);
    }
  });
  var subset = classes.filter(function (cls) { return keep[cls.key]; });
  return graph.createMermaid(options, subset, kept);
}

/**
 * Write one .mmd per folder into outDir/<baseName>-folders/. Returns the written paths.
 * Folders are taken from the classes, so a folder with no classes gets no file.
 */
function writeFolderDiagrams(options, outDir, baseName, classes, relations) {
  var folders = {};
  classes.forEach(function (cls) { folders[graph.folderOf(cls)] = true; });
  var dir = path.join(outDir, baseName.replace(/\.mmd$/i, "") + "-folders");
  fs.mkdirSync(dir, { recursive: true });
  var written = [];
  Object.keys(folders).sort().forEach(function (folder) {
    var file = path.join(dir, fileNameFor(folder));
    fs.writeFileSync(file, folderDiagram(folder, classes, relations, options) + "\n", "utf8");
    written.push(file);
  });
  console.log("Per-folder diagrams written to " + dir + " (" + written.length + " files)");
  return written;
}

module.exports = { writeFolderDiagrams: writeFolderDiagrams, folderDiagram: folderDiagram, fileNameFor: fileNameFor };
