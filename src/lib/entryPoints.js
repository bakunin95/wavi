"use strict";
// Finds the entry files of an analysed folder from the package.json that owns it (main, module, bin, exports).
// A file counts as an entry when package.json names it, or when the package's entry file imports it.
var fs = require("fs");
var path = require("path");
var parseJs = require("./parseJs");
var astWalk = require("./astWalk");

var SOURCE_EXT = [".js", ".jsx", ".ts", ".tsx", ".mjs", ".cjs"];
var MAX_UP = 5;

function findPackageRoot(folder) {
  var dir = path.resolve(folder);
  for (var i = 0; i <= MAX_UP; i++) {
    if (fs.existsSync(path.join(dir, "package.json"))) return dir;
    var parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return null;
}

function readPackage(pkgDir) {
  try {
    return JSON.parse(fs.readFileSync(path.join(pkgDir, "package.json"), "utf8"));
  } catch (e) {
    return null;
  }
}

/** Collect every string target in a package.json field (string, array, or nested object such as exports). */
function collectTargets(value, out) {
  if (typeof value === "string") out.push(value);
  else if (Array.isArray(value)) value.forEach(function (v) { collectTargets(v, out); });
  else if (value && typeof value === "object") Object.keys(value).forEach(function (k) { collectTargets(value[k], out); });
  return out;
}

/** Resolve a module specifier relative to a file, trying extensions and index files. Returns absolute path or null. */
function resolveFile(fromFile, spec) {
  if (typeof spec !== "string" || spec.charAt(0) !== ".") return null;
  var base = path.resolve(path.dirname(fromFile), spec);
  var candidates = [base].concat(SOURCE_EXT.map(function (e) { return base + e; }))
    .concat(SOURCE_EXT.map(function (e) { return path.join(base, "index" + e); }));
  for (var i = 0; i < candidates.length; i++) {
    try {
      if (fs.statSync(candidates[i]).isFile()) return candidates[i];
    } catch (e) { /* not found */ }
  }
  return null;
}

/** Files that `file` imports or requires, as absolute paths. */
function importsOf(file) {
  var out = [];
  var code;
  try {
    code = fs.readFileSync(file, "utf8");
  } catch (e) {
    return out;
  }
  var ast;
  try {
    ast = parseJs.parseProgram(code, file);
  } catch (e) {
    return out;
  }
  function add(spec) {
    var resolved = resolveFile(file, spec);
    if (resolved) out.push(resolved);
  }
  astWalk.simple(ast, {
    ImportDeclaration: function (n) { if (n.source) add(n.source.value); },
    ExportAllDeclaration: function (n) { if (n.source) add(n.source.value); },
    ExportNamedDeclaration: function (n) { if (n.source) add(n.source.value); },
    CallExpression: function (n) {
      if (n.callee && n.callee.type === "Identifier" && n.callee.name === "require" &&
          n.arguments.length === 1 && n.arguments[0].type === "Literal") {
        add(n.arguments[0].value);
      }
    }
  });
  return out;
}

function toRelative(folder, abs) {
  var rel = path.relative(folder, abs);
  if (!rel || rel.indexOf("..") === 0 || path.isAbsolute(rel)) return null;
  return rel.split(path.sep).join("/");
}

/**
 * Entry files of `folder`, as paths relative to `folder` (forward slashes).
 * Empty when no package.json owns the folder.
 */
function findEntryPaths(folder) {
  var root = findPackageRoot(folder);
  if (!root) return [];
  var folderAbs = path.resolve(folder);
  var pkg = readPackage(root);
  if (!pkg) return [];

  // Node resolves a missing "main" to index.js at the package root.
  var targets = collectTargets(pkg.main !== undefined ? pkg.main : "index.js", [])
    .concat(collectTargets(pkg.module, []))
    .concat(collectTargets(pkg.bin, []))
    .concat(collectTargets(pkg.exports, []));
  var entries = new Set();

  targets.forEach(function (t) {
    if (!/\.(c|m)?[jt]sx?$/.test(t)) return;
    var abs = path.resolve(root, t);
    var rel = toRelative(folderAbs, abs);
    if (rel) entries.add(rel);
    else if (fs.existsSync(abs)) {
      // Entry lives outside the folder (e.g. package root index.js): follow its imports into the folder.
      importsOf(abs).forEach(function (dep) {
        var depRel = toRelative(folderAbs, dep);
        if (depRel) entries.add(depRel);
      });
    }
  });
  return Array.from(entries).sort();
}

module.exports = { findEntryPaths: findEntryPaths, findPackageRoot: findPackageRoot };
