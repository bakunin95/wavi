"use strict";
// Leaf module: no outgoing imports; provides directory scan and file tree for the analyzer.
var fs = require("fs");
var path = require("path");
var _ = require("underscore")._;

/**
 * Options: { extensions: string[], excludeDirs: string[], includeNodeModules: boolean }
 * Returns Promise<{ files: string[], tree: { path, name, type, children } }>
 */
function scanWithOptions(dir, options, callback) {
  var extensions = options.extensions || ["js", "ts", "tsx", "html", "css"];
  var excludeDirs = options.excludeDirs || ["node_modules"];
  var includeNodeModules = options.includeNodeModules === true;

  var normalizedDir = path.resolve(dir).replace(/\\/g, "/");
  var returnFiles = [];
  var treeRoot = { path: normalizedDir, name: path.basename(normalizedDir) || normalizedDir, type: "dir", children: [] };

  function addToTree(filePath, isDir) {
    var relative = path.relative(normalizedDir, filePath).replace(/\\/g, "/");
    var parts = relative.split("/").filter(Boolean);
    var current = treeRoot;
    for (var i = 0; i < parts.length; i++) {
      var segment = parts[i];
      var isLast = i === parts.length - 1;
      var fullPath = path.join(normalizedDir, parts.slice(0, i + 1).join(path.sep)).replace(/\\/g, "/");
      var existing = current.children && current.children.find(function (c) { return c.name === segment; });
      if (existing) {
        current = existing;
      } else {
        var node = { path: fullPath, name: segment, type: isLast && !isDir ? "file" : "dir", children: isDir || !isLast ? [] : undefined };
        if (!current.children) current.children = [];
        current.children.push(node);
        current = node;
      }
    }
    if (isDir) current.type = "dir";
  }

  function walk(currentDir, done) {
    fs.readdir(currentDir, function (err, files) {
      if (err) return done(err);
      if (!files || files.length === 0) return done(null);

      var pending = files.length;
      files.forEach(function (file) {
        var filePath = path.join(currentDir, file).replace(/\\/g, "/");
        fs.stat(filePath, function (err, stat) {
          if (err) {
            pending--;
            if (pending === 0) done(null);
            return;
          }
          if (stat.isDirectory()) {
            if (!includeNodeModules && excludeDirs.indexOf(file) !== -1) {
              pending--;
              if (pending === 0) done(null);
              return;
            }
            addToTree(filePath, true);
            walk(filePath, function (err) {
              pending--;
              if (pending === 0) done(null);
            });
          } else if (stat.isFile()) {
            var ext = file.indexOf(".") > -1 ? file.split(".").pop().toLowerCase() : "";
            if (_.contains(extensions, ext)) {
              if (filePath.substring(0, 2) === "./") filePath = filePath.substring(2);
              returnFiles.push(filePath);
              addToTree(filePath, false);
            }
            pending--;
            if (pending === 0) done(null);
          } else {
            pending--;
            if (pending === 0) done(null);
          }
        });
      });
    });
  }

  walk(normalizedDir, function (err) {
    if (err) return callback(err, null);
    callback(null, { files: returnFiles, tree: treeRoot });
  });
}

/**
 * Promise-based scan. options: { extensions, excludeDirs, includeNodeModules }
 * @returns {Promise<{ files: string[], tree: object }>}
 */
function scanFilesWithTree(websiteFolder, options) {
  return new Promise(function (resolve, reject) {
    scanWithOptions(websiteFolder, options, function (err, result) {
      if (err) reject(err);
      else resolve(result);
    });
  });
}

// Legacy callback API for backward compatibility
module.exports = function scan(dir, suffix, include_node_modules, callback) {
  var extensions = typeof suffix === "string" ? [suffix] : (suffix || ["js", "ts", "tsx", "html", "css"]);
  var excludeDirs = include_node_modules === false ? ["node_modules"] : [];
  scanWithOptions(dir, { extensions: extensions, excludeDirs: excludeDirs, includeNodeModules: !!include_node_modules }, function (err, result) {
    if (err) return callback(err);
    callback(null, result ? result.files : []);
  });
};

module.exports.scanFilesWithTree = scanFilesWithTree;
module.exports.scanWithOptions = scanWithOptions;
