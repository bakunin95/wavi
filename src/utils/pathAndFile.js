"use strict";
// Leaf module: no outgoing imports; provides path and file read/write/normalize for parsers and pipeline.
var fs = require("fs");
var path = require("path");

/**
 * Path and file helpers: read, write, normalize paths. Used by parsers and pipeline.
 */
var pathAndFile = {
  read: function (pathArg) {
    return new Promise(function (resolve, reject) {
      fs.readFile(pathArg, "utf-8", function (error, data) {
        if (error) return reject(error);
        resolve([pathArg, data]);
      });
    });
  },
  writefile: function (file) {
    return function (buffer) {
      return new Promise(function (resolve, reject) {
        fs.writeFile(file, buffer, function (err) {
          if (err) reject(err);
          else resolve();
        });
      });
    };
  },
  read_node: function (node) {
    return new Promise(function (resolve, reject) {
      fs.readFile(node.name, "utf-8", function (error, data) {
        if (error) return reject(error);
        resolve([node, data]);
      });
    });
  },
  correctPathSync: function (filePath, parent, extension) {
    if (!parent || typeof parent !== "string") return filePath;
    var match = parent.match(/(.*)[\/\\]/);
    var folder = match && match[1] ? match[1] : "";
    var mixedPath = path.normalize((folder ? folder + "/" : "") + filePath);
    mixedPath = mixedPath.replace(/\\/g, "/").replace("//", "/");
    if (extension && mixedPath.substr(mixedPath.length - extension.length) !== extension) {
      mixedPath = mixedPath + extension;
    }
    return mixedPath;
  },
  normalizePathForMatch: function (pathStr, basePath) {
    if (pathStr == null || pathStr === "") return pathStr;
    var resolved = basePath ? path.resolve(path.dirname(basePath), pathStr) : path.resolve(pathStr);
    var normalized = resolved.replace(/\\/g, "/").replace(/\/+/g, "/");
    if (process.platform === "win32") {
      normalized = normalized.toLowerCase();
    }
    return normalized;
  },
  normalize: function (filePath, folder) {
    folder = folder === undefined ? "" : folder + "/";
    var mixedPath = path.normalize(folder + filePath);
    return mixedPath.replace(/\\/g, "/").replace("//", "/");
  },
  append: function (file, text) {
    fs.appendFileSync(file, text + "\n");
  }
};

module.exports = pathAndFile;
