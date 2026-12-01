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

var snapshotFile = "model.json";
var snapshotVersion = 2;

function getSnapshotPath(websiteFolder) {
  return path.join(websiteFolder, cacheDir, snapshotFile);
}

/**
 * Key that identifies one exact analysis input: every scanned file's content hash, the effective config, and the snapshot format version.
 * If the key matches the stored snapshot, the stored model is still correct.
 * @param {string[]} files - Scanned files
 * @param {Object} hashCache - map from filesToParse().cache (must hold an entry for every file)
 * @param {Object} cfg - Effective config
 * @returns {string}
 */
function snapshotKey(files, hashCache, cfg, extra) {
  var entries = files.map(function (f) {
    return [f, hashCache[f] ? hashCache[f].hash : null];
  }).sort(function (a, b) { return a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0; });
  return hashContent(JSON.stringify({ v: snapshotVersion, files: entries, cfg: cfg, extra: extra || null }));
}

/**
 * Content hash of each plugin module. A changed plugin must not reuse a snapshot made by the old one.
 * Resolved the same way the registry loads plugins; a plugin that cannot be found hashes to null.
 * @param {string[]} plugins - Plugin specs from config (paths or package names)
 * @returns {Array<[string, string|null]>}
 */
function pluginHashes(plugins) {
  return (plugins || []).map(function (spec) {
    try {
      return [spec, hashContent(fs.readFileSync(require.resolve(spec), "utf8"))];
    } catch (e) {
      return [spec, null];
    }
  });
}

/**
 * Hash of wavi's own JavaScript sources under src. A change to a parser or the model changes the output,
 * so the snapshot must not be reused across such changes.
 */
function engineHash() {
  var root = path.resolve(__dirname, "..");
  var h = crypto.createHash("sha256");
  (function walk(dir) {
    fs.readdirSync(dir).sort().forEach(function (name) {
      var full = path.join(dir, name);
      if (fs.statSync(full).isDirectory()) walk(full);
      else if (name.endsWith(".js")) h.update(name + "\0" + fs.readFileSync(full, "utf8") + "\0");
    });
  })(root);
  return h.digest("hex");
}

/**
 * Load the stored model snapshot. Returns null if missing or unreadable.
 * @param {string} websiteFolder
 * @returns {{ key: string, model: Object }|null}
 */
function loadSnapshot(websiteFolder) {
  try {
    return JSON.parse(fs.readFileSync(getSnapshotPath(websiteFolder), "utf8"));
  } catch (e) {
    return null;
  }
}

/**
 * Store the full model produced by a complete parse, so an unchanged tree can reuse it.
 * @param {string} websiteFolder
 * @param {string} key - from snapshotKey()
 * @param {Object} model - from db.snapshot()
 */
function saveSnapshot(websiteFolder, key, model) {
  fs.mkdirSync(path.join(websiteFolder, cacheDir), { recursive: true });
  fs.writeFileSync(getSnapshotPath(websiteFolder), JSON.stringify({ key: key, model: model }), "utf8");
}

module.exports = {
  loadCache: loadCache,
  saveCache: saveCache,
  getCachePath: getCachePath,
  hashContent: hashContent,
  filesToParse: filesToParse,
  snapshotKey: snapshotKey,
  pluginHashes: pluginHashes,
  engineHash: engineHash,
  loadSnapshot: loadSnapshot,
  saveSnapshot: saveSnapshot
};
