"use strict";
// Leaf module: the env matrix — which env vars the code reads, which are declared
// in .env.example, which leak to the client (NEXT_PUBLIC_ / VITE_), and the
// package.json dependencies behind the runtime topology.
var fs = require("fs");
var path = require("path");

function parseEnvExample(text) {
  var vars = [];
  String(text || "").split(/\r?\n/).forEach(function (line) {
    var clean = line.trim();
    if (!clean || clean.charAt(0) === "#") return;
    var eq = clean.indexOf("=");
    if (eq === -1) return;
    var name = clean.slice(0, eq).trim();
    if (/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) vars.push(name);
  });
  return vars;
}

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch (e) {
    return null;
  }
}

/**
 * @param {{ rootFolder: string, graph: { nodes: Array } }} input
 * @returns {{ vars: Array, undeclared: Array, unused: Array, dependencies: Array }}
 */
function buildEnvMatrix(input) {
  var rootFolder = input.rootFolder;
  var graph = input.graph || { nodes: [] };

  var referenced = {};
  (graph.nodes || []).forEach(function (node) {
    var rel = node.path || node.file;
    (node.capabilities || []).forEach(function (cap) {
      if (cap.kind !== "env" || !cap.name) return;
      if (!referenced[cap.name]) referenced[cap.name] = [];
      if (referenced[cap.name].indexOf(rel) === -1) referenced[cap.name].push(rel);
    });
  });

  // Prisma schemas read env vars too: datasource db { url = env("DATABASE_URL") }.
  (function scanSchemas(dir) {
    var entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch (e) {
      return;
    }
    entries.forEach(function (entry) {
      if (["node_modules", ".git", ".wavi", "dist", "build", ".next"].indexOf(entry.name) !== -1) return;
      var full = path.join(dir, entry.name);
      if (entry.isDirectory()) scanSchemas(full);
      else if (entry.isFile() && /\.prisma$/.test(entry.name)) {
        var text = fs.readFileSync(full, "utf8");
        var m;
        var re = /env\("([A-Za-z_][A-Za-z0-9_]*)"\)/g;
        var rel = path.relative(rootFolder, full).replace(/\\/g, "/");
        while ((m = re.exec(text)) !== null) {
          if (!referenced[m[1]]) referenced[m[1]] = [];
          if (referenced[m[1]].indexOf(rel) === -1) referenced[m[1]].push(rel);
        }
      }
    });
  })(rootFolder);

  var declared = [];
  var envExample = path.join(rootFolder, ".env.example");
  if (fs.existsSync(envExample)) declared = parseEnvExample(fs.readFileSync(envExample, "utf8"));

  var pkg = readJson(path.join(rootFolder, "package.json")) || {};
  var deps = {};
  ["dependencies", "devDependencies"].forEach(function (section) {
    Object.keys(pkg[section] || {}).forEach(function (name) { deps[name] = pkg[section][name]; });
  });

  var vars = Object.keys(referenced).sort().map(function (name) {
    return {
      name: name,
      referencedBy: referenced[name].sort(),
      declared: declared.indexOf(name) !== -1,
      clientExposed: name.indexOf("NEXT_PUBLIC_") === 0 || name.indexOf("VITE_") === 0
    };
  });
  var undeclared = vars.filter(function (v) { return !v.declared; }).map(function (v) { return v.name; });
  var unused = declared.filter(function (name) { return !referenced[name]; });

  return {
    vars: vars,
    undeclared: undeclared,
    unused: unused,
    dependencies: Object.keys(deps).sort().map(function (name) { return { name: name, version: deps[name] }; })
  };
}

module.exports = { buildEnvMatrix: buildEnvMatrix, parseEnvExample: parseEnvExample };
