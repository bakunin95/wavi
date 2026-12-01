"use strict";
// Plain-text rendering of the model: a folder tree with each file, its classes and members, then the relations.
// Readable in any terminal, diff-friendly, and no Mermaid or browser needed.
var graph = require("./graph");
var capabilities = require("./capabilities");

function displayName(cls) {
  var file = String(cls.file || cls.name || "").replace(/\\/g, "/");
  if (cls.is_global === true) return file;
  return cls.name || ("class_" + cls.key);
}

function sortByName(list) {
  return list.slice().sort(function (a, b) { return a.label < b.label ? -1 : a.label > b.label ? 1 : 0; });
}

/**
 * @param {Array} classes - Canonical classes
 * @param {Array} relations - Canonical relations
 * @returns {string} The text diagram
 */
function renderText(classes, relations) {
  // folder -> file path -> { file: cls or null, classes: [] }
  var tree = { folders: {}, files: {} };
  var fileOwner = {};

  function folderNode(folderPath) {
    var node = tree;
    if (!folderPath) return node;
    folderPath.split("/").forEach(function (part) {
      if (!node.folders[part]) node.folders[part] = { folders: {}, files: {} };
      node = node.folders[part];
    });
    return node;
  }

  classes.forEach(function (cls) {
    var owner = String(cls.file || cls.name || "").replace(/\\/g, "/");
    var folder = graph.folderOf(cls);
    var parent = folderNode(folder);
    var base = owner.split("/").pop();
    if (!parent.files[base]) parent.files[base] = { name: base, file: null, classes: [] };
    if (cls.is_global === true) {
      parent.files[base].file = cls;
      fileOwner[cls.key] = parent.files[base];
    }
    if (cls.is_global !== true) {
      parent.files[base].classes.push(cls);
    }
  });

  function fileLabel(entry) {
    var f = entry.file;
    var type = f && f.type ? " [" + f.type.toUpperCase() + "]" : "";
    return entry.name + type;
  }

  function memberLines(cls, prefix) {
    var lines = [];
    if (cls.is_global === true) {
      capabilities.forDiagram(cls.capabilities, 8).forEach(function (line) {
        lines.push(prefix + "  " + line);
      });
    }
    (cls.properties || []).forEach(function (p) { lines.push(prefix + "  " + p); });
    (cls.methods || []).forEach(function (m) { lines.push(prefix + "  " + m); });
    return lines;
  }

  function renderFolder(node, indent, out) {
    var folders = Object.keys(node.folders).sort();
    var files = sortByName(Object.keys(node.files).map(function (k) {
      return { label: k, entry: node.files[k] };
    })).map(function (x) { return x.entry; });
    var items = folders.map(function (f) { return { kind: "folder", name: f }; })
      .concat(files.map(function (e) { return { kind: "file", entry: e }; }));
    items.forEach(function (item, i) {
      var last = i === items.length - 1;
      var branch = last ? "└── " : "├── ";
      var childIndent = indent + (last ? "    " : "│   ");
      if (item.kind === "folder") {
        out.push(indent + branch + item.name + "/");
        renderFolder(node.folders[item.name], childIndent, out);
      } else {
        var entry = item.entry;
        out.push(indent + branch + fileLabel(entry));
        var inner = [];
        if (entry.file) memberLines(entry.file, "").forEach(function (l) { inner.push(l); });
        entry.classes.sort(function (a, b) { return a.name < b.name ? -1 : 1; }).forEach(function (cls) {
          inner.push("class " + displayName(cls));
          memberLines(cls, "").forEach(function (l) { inner.push("  " + l); });
        });
        inner.forEach(function (line) { out.push(childIndent + line); });
      }
    });
  }

  var out = ["."];
  renderFolder(tree, "", out);

  var labels = {};
  classes.forEach(function (cls) { labels[cls.key] = displayName(cls); });
  var edges = relations
    .filter(function (rel) { return labels[rel.from] !== undefined && labels[rel.to] !== undefined; })
    .map(function (rel) {
      var arrow = rel.relationship === "composition" ? "*--" : "-->";
      return "  " + labels[rel.from] + " " + arrow + " " + labels[rel.to] + "  (" + (rel.relationship || "relation") + ")";
    })
    .sort();
  out.push("");
  out.push("Relations (" + edges.length + "):");
  out = out.concat(edges);
  return out.join("\n") + "\n";
}

module.exports = { renderText: renderText };
