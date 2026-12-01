"use strict";
// Leaf module: no outgoing imports; provides file-hash cache load/save and filesToParse for the analyzer.
var fs = require("fs");
var path = require("path");
var crypto = require("crypto");

var cacheDir = ".wavi";
var cacheFile = "cache.json";

/**
 * Get cache file path for a given project root.
 * @param {string} websiteFolder - Project root
 * @returns {string}
 */
function getCachePath(websiteFolder) {
  return path.join(websiteFolder, cacheDir, cacheFile);
}

/**
 * Compute SHA-256 hash of content.
 * @param {string} content
 * @returns {string}
 */
function hashContent(content) {
  return crypto.createHash("sha256").update(content, "utf8").digest("hex");
}

/**
 * Load cache from disk. Returns {} if missing or invalid.
 * @param {string} websiteFolder
 * @returns {Object} map of filePath -> { hash, lastModified }
 */
function loadCache(websiteFolder) {
  var cachePath = getCachePath(websiteFolder);
  try {
    var data = fs.readFileSync(cachePath, "utf8");
    return JSON.parse(data);
  } catch (e) {
    return {};
  }
}

/**
 * Save cache to disk. Creates .wavi dir if needed.
 * @param {string} websiteFolder
 * @param {Object} cache - map of filePath -> { hash, lastModified }
 */
function saveCache(websiteFolder, cache) {
  var dir = path.join(websiteFolder, cacheDir);
  try {
    fs.mkdirSync(dir, { recursive: true });
  } catch (e) {}
  var cachePath = getCachePath(websiteFolder);
  fs.writeFileSync(cachePath, JSON.stringify(cache, null, 2), "utf8");
}

/**
 * Which files need parsing: not in cache or hash changed.
 * @param {string[]} files - Full list of file paths
 * @param {Object} cache - from loadCache
 * @param {Object} contentByPath - optional map path -> content (if already read)
 * @returns {{ toParse: string[], cache: Object }} - toParse list and updated cache (with new hashes for parsed files)
 */
function filesToParse(files, cache, contentByPath) {
  var toParse = [];
  var nextCache = Object.assign({}, cache);
  contentByPath = contentByPath || {};

  files.forEach(function (filePath) {
    var content = contentByPath[filePath];
    var stat = null;
    try {
      stat = fs.statSync(filePath);
    } catch (e) {
      toParse.push(filePath);
      return;
    }
    var hash = content !== undefined ? hashContent(content) : null;
    if (hash === null) {
      try {
        content = fs.readFileSync(filePath, "utf8");
        hash = hashContent(content);
      } catch (e) {
        toParse.push(filePath);
        return;
      }
    }
    var cached = nextCache[filePath];
    if (!cached || cached.hash !== hash) {
      toParse.push(filePath);
      nextCache[filePath] = { hash: hash, lastModified: stat.mtimeMs };
    }
  });

  return { toParse: toParse, cache: nextCache };
}

module.exports = {
  loadCache: loadCache,
  saveCache: saveCache,
  getCachePath: getCachePath,
  hashContent: hashContent,
  filesToParse: filesToParse
};
