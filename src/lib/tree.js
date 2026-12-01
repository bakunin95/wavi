"use strict";
// Leaf module: turns the flat model (classes + relations) into a directory tree.
// Folders contain folders and files; files contain their members (classes, functions, elements).
// Relations stay as edges between node keys, with paths added so the file is readable on its own.

/**
 * Path of a class relative to the analysed folder, with forward slashes.
 * Names outside the root keep their full path.
 */
function relativeName(name, rootFolder) {
  var value = String(name || "").replace(/\\/g, "/");
  if (!rootFolder) return value;
  var root = String(rootFolder).replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase() + "/";
  if (value.toLowerCase().indexOf(root) === 0) return value.slice(root.length);
  return value;
}

/** The file a class belongs to: file-level records own their own name, members point at their file. */
function ownerOf(cls) {
  if (cls.is_global === true) return cls.name;
  return cls.file || cls.name;
}

function makeFolder(name, path) {
  return { type: "folder", name: name, path: path, folders: {}, files: {} };
}

/**
 * Build the tree. Returns a plain object with `root` (nested folders/files) and `relations` (edges).
 * @param {Array} classes - From db.getClasses()
 * @param {Array} relations - From db.getRelations()
 * @param {string} [rootFolder] - Analysed folder; paths are made relative to it
 * @returns {{ root: Object, relations: Array }}
 */
function buildTree(classes, relations, rootFolder) {
  var root = makeFolder("", "");
  var fileByOwner = {};
  var pathByKey = {};

  // 1. One file node per owner path, placed in its folder.
  classes.forEach(function (cls) {
    var owner = ownerOf(cls);
    var rel = relativeName(owner, rootFolder);
    pathByKey[cls.key] = rel;
    if (fileByOwner[owner]) return;

    var parts = rel.split("/").filter(Boolean);
    var fileName = parts.pop() || rel;
    var folder = root;
    var folderPath = "";
    parts.forEach(function (part) {
      folderPath = folderPath ? folderPath + "/" + part : part;
      if (!folder.folders[part]) folder.folders[part] = makeFolder(part, folderPath);
      folder = folder.folders[part];
    });
    var node = { type: "file", name: fileName, path: rel, key: null, fileType: null, members: [] };
    folder.files[fileName] = node;
    fileByOwner[owner] = node;
  });

  // 2. Fill file nodes: the file record itself, then its members.
  classes.forEach(function (cls) {
    var owner = ownerOf(cls);
    var node = fileByOwner[owner];
    if (cls.is_global === true) {
      node.key = cls.key;
      node.fileType = cls.type || null;
    } else {
      node.members.push({
        key: cls.key,
        name: cls.name,
        type: cls.type || null,
        properties: (cls.properties || []).slice(),
        methods: (cls.methods || []).slice()
      });
    }
  });

  // 3. Convert the keyed maps to sorted arrays, so the output is stable.
  function finish(folder) {
    var folders = Object.keys(folder.folders).sort().map(function (k) {
      return finish(folder.folders[k]);
    });
    var files = Object.keys(folder.files).sort().map(function (k) {
      var f = folder.files[k];
      f.members.sort(function (a, b) { return a.name < b.name ? -1 : a.name > b.name ? 1 : 0; });
      return f;
    });
    return { type: folder.type, name: folder.name, path: folder.path, folders: folders, files: files };
  }

  var edges = (relations || []).map(function (rel) {
    return {
      from: rel.from,
      to: rel.to,
      relationship: rel.relationship,
      fromPath: pathByKey[rel.from] || null,
      toPath: pathByKey[rel.to] || null
    };
  });

  return { root: finish(root), relations: edges };
}

module.exports = { buildTree: buildTree, relativeName: relativeName };
