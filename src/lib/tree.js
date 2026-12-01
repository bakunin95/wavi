"use strict";
// Leaf module: the model's tree store.
// Folders hold folders and files; a file holds its own record and its members (classes, functions, elements).
// Relations are kept as edges between class keys. The flat list is a derived view (see listClasses).

/**
 * Path of a name relative to the analysed folder, with forward slashes. Names outside the root keep their full path.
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

/** Create an empty store for one analysed folder. */
function createStore(rootFolder) {
  return {
    rootFolder: rootFolder || null,
    root: makeFolder("", ""),
    fileByOwner: {},
    index: {},
    pathByKey: {}
  };
}

/**
 * Put a class into the store, under its file. The record object is kept by reference, so later
 * mutations (addProperty, setClass) are visible to the store. Returns the file node.
 */
function insertClass(store, cls) {
  var owner = ownerOf(cls);
  var rel = relativeName(owner, store.rootFolder);
  store.index[cls.key] = cls;
  store.pathByKey[cls.key] = rel;

  var node = store.fileByOwner[owner];
  if (!node) {
    var parts = rel.split("/").filter(Boolean);
    var fileName = parts.pop() || rel;
    var folder = store.root;
    var folderPath = "";
    parts.forEach(function (part) {
      folderPath = folderPath ? folderPath + "/" + part : part;
      if (!folder.folders[part]) folder.folders[part] = makeFolder(part, folderPath);
      folder = folder.folders[part];
    });
    node = { type: "file", name: fileName, path: rel, record: null, members: {} };
    folder.files[fileName] = node;
    store.fileByOwner[owner] = node;
  }

  if (cls.is_global === true) {
    node.record = cls;
  } else {
    node.members[cls.key] = cls;
  }
  return node;
}

/** Flat list of all classes, sorted by key. Objects are the stored records, not copies. */
function listClasses(store) {
  return Object.keys(store.index)
    .map(Number)
    .sort(function (a, b) { return a - b; })
    .map(function (k) { return store.index[k]; });
}

function memberView(cls) {
  return {
    key: cls.key,
    name: cls.name,
    type: cls.type || null,
    properties: (cls.properties || []).slice(),
    methods: (cls.methods || []).slice(),
    capabilities: (cls.capabilities || []).slice()
  };
}

/**
 * Serialise the store to plain data: { root, relations }. Folders and files are sorted by name, members by name.
 * Relations are edges with the file path at each end.
 */
function serialize(store, relations) {
  function finish(folder) {
    var folders = Object.keys(folder.folders).sort().map(function (k) {
      return finish(folder.folders[k]);
    });
    var files = Object.keys(folder.files).sort().map(function (k) {
      var f = folder.files[k];
      var rec = f.record;
      var members = Object.keys(f.members)
        .map(function (key) { return memberView(f.members[key]); })
        .sort(function (a, b) { return a.name < b.name ? -1 : a.name > b.name ? 1 : 0; });
      return {
        type: "file",
        name: f.name,
        path: f.path,
        key: rec ? rec.key : null,
        fileType: rec ? (rec.type || null) : null,
        capabilities: rec ? (rec.capabilities || []).slice() : [],
        members: members
      };
    });
    return { type: "folder", name: folder.name, path: folder.path, folders: folders, files: files };
  }

  var edges = (relations || []).map(function (rel) {
    return {
      from: rel.from,
      to: rel.to,
      relationship: rel.relationship,
      fromPath: store.pathByKey[rel.from] || null,
      toPath: store.pathByKey[rel.to] || null
    };
  });

  return { root: finish(store.root), relations: edges };
}

/**
 * Full-fidelity raw copy of the store, for the cache snapshot. Keeps every field of every class.
 * fromRaw() rebuilds the same store from it.
 */
function toRaw(store) {
  function walk(folder) {
    return {
      name: folder.name,
      path: folder.path,
      folders: Object.keys(folder.folders).sort().map(function (k) { return walk(folder.folders[k]); }),
      files: Object.keys(folder.files).sort().map(function (k) {
        var f = folder.files[k];
        return {
          name: f.name,
          path: f.path,
          record: f.record,
          members: Object.keys(f.members).sort(function (a, b) { return Number(a) - Number(b); }).map(function (m) { return f.members[m]; })
        };
      })
    };
  }
  return { rootFolder: store.rootFolder, root: walk(store.root) };
}

/** Rebuild a store from toRaw() output. Keys and field values are preserved. */
function fromRaw(raw) {
  var store = createStore(raw.rootFolder);
  function walk(folder) {
    (folder.files || []).forEach(function (f) {
      if (f.record) insertClass(store, f.record);
      (f.members || []).forEach(function (m) { insertClass(store, m); });
    });
    (folder.folders || []).forEach(walk);
  }
  walk(raw.root);
  return store;
}

/**
 * Build a store from a flat class list, then serialise. Kept for callers that have a flat list.
 * @param {Array} classes - From db.getClasses()
 * @param {Array} relations - From db.getRelations()
 * @param {string} [rootFolder] - Analysed folder; paths are made relative to it
 * @returns {{ root: Object, relations: Array }}
 */
function buildTree(classes, relations, rootFolder) {
  var store = createStore(rootFolder);
  classes.forEach(function (cls) { insertClass(store, cls); });
  return serialize(store, relations);
}

module.exports = {
  buildTree: buildTree,
  relativeName: relativeName,
  ownerOf: ownerOf,
  createStore: createStore,
  insertClass: insertClass,
  listClasses: listClasses,
  serialize: serialize,
  toRaw: toRaw,
  fromRaw: fromRaw
};
