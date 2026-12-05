"use strict";
var path = require("path");
var utils = require("../utils/utils");
var configLoader = require("./config");
var cache = require("./cache");
var tsconfigPaths = require("./tsconfigPaths");
var parsersFacade = require("../parsers/facade");
var db = require("./database");
var fileIdentifier = require("./fileIdentifier");
var semantics = require("./semantics");
var outputWriter = require("./outputWriter");

/** Extension -> { type, fill } for file identification (data.json / graph). */
var extensionTypeMap = { html: { type: "html", fill: "lightsalmon" }, css: { type: "css", fill: "lightgreen" }, js: { type: "js", fill: "lightyellow" }, ts: { type: "ts", fill: "lightblue" }, tsx: { type: "tsx", fill: "lightblue" }, jsx: { type: "jsx", fill: "lightyellow" }, json: { type: "json", fill: "white" } };

function onerror(err) {
  console.error(err.stack);
}

/**
 * Central coordinator for the analysis pipeline. Orchestrates config, scan, cache, fileIdentifier, parsers, outputWriter.
 * @param {Object} options - useCache, progress, configPath, writeJson, writeJsonIndex, writeRecommendations, etc.
 * @param {string} websiteFolder - Root folder to analyze
 * @param {string} websiteTarget - Output path (e.g. graph.svg)
 */
async function analyze(options, websiteFolder, websiteTarget) {
  websiteFolder = path.resolve(websiteFolder).replace(/\\/g, "/");
  websiteTarget = path.resolve(websiteTarget).replace(/\\/g, "/");
  options.rootFolder = websiteFolder;

  if (typeof db.reset === "function") {
    db.reset();
  }
  db.setRootFolder(websiteFolder);

  var useCache = options.useCache !== false;
  var showProgress = options.progress === true;

  var cfg = configLoader.loadConfig(websiteFolder, options.configPath);
  // tsconfig `paths` aliases (`@/components/x`): loaded once per run so the JS parser
  // can resolve aliased imports to real files instead of dropping the edge.
  var tsconfig = tsconfigPaths.loadTsconfigPaths(websiteFolder);
  db.setAliasResolver(tsconfig ? tsconfigPaths.createAliasResolver(tsconfig) : null);
  // Cluster regrouping overrides ride along to the output writer, which hands them to the
  // clusters module. Null (the common case) means the automatic split, unchanged.
  options.clusterOverrides = cfg.clusters || null;
  if (options.extensions && Array.isArray(options.extensions) && options.extensions.length > 0) {
    cfg.extensions = options.extensions;
  } else if (cfg.extensions && cfg.extensions.length === 0) {
    cfg.extensions = ["js", "ts", "tsx", "html", "css"];
  }

  console.log("Processing website: " + websiteFolder);

  try {
    utils.startTimer();

    var scanResult = await utils.scanFilesWithTree(websiteFolder, cfg);
    var allFiles = scanResult.files;
    db.setDirectoryTree(scanResult.tree);

    // Parsing is all-or-nothing. Parsers write into one shared model, so a partial parse
    // would drop the relations and members of unchanged files. The cache therefore only
    // skips the whole parse when nothing it depends on has changed.
    var reused = false;
    var hashCache = null;
    var key = null;
    if (useCache) {
      hashCache = cache.filesToParse(allFiles, cache.loadCache(websiteFolder)).cache;
      key = cache.snapshotKey(allFiles, hashCache, cfg, { plugins: cache.pluginHashes(cfg.plugins), engine: cache.engineHash(), tsconfig: tsconfig ? tsconfig.hash : null });
      var snap = cache.loadSnapshot(websiteFolder);
      if (snap && snap.key === key && snap.model) {
        db.restore(snap.model);
        reused = true;
        console.log("Cache: no changes since last run, reusing " + db.getClasses().length + " classes.");
      }
    }

    if (!reused) {
      var identifiedFiles = await fileIdentifier.identifyFiles(allFiles, cfg, extensionTypeMap, db);
      db.setIdentifiedFiles(identifiedFiles);

      var parsers = parsersFacade.getParsers(cfg);
      var toParseSet = {};
      allFiles.forEach(function (p) {
        toParseSet[utils.normalizePathForMatch(p)] = true;
      });

      await parsersFacade.runParsers(parsers, allFiles, toParseSet, showProgress, db);

      if (useCache) {
        cache.saveCache(websiteFolder, hashCache);
        cache.saveSnapshot(websiteFolder, key, db.snapshot());
      }
    }

    // Cross-language facts that need every file parsed first: which pages a stylesheet styles.
    // Safe to run on a cache hit too; relations and capabilities are de-duplicated.
    semantics.linkStylesheets(db);
  } catch (err) {
    onerror(err);
    return false;
  }

  var classes = db.getClasses();
  var relations = db.getRelations();
  await outputWriter.write(options, websiteTarget, classes, relations);

  var propertiesCount = 0;
  var methodsCount = 0;
  classes.forEach(function (cls) {
    propertiesCount += (cls.properties && cls.properties.length) || 0;
    methodsCount += (cls.methods && cls.methods.length) || 0;
  });
  utils.stopTimer();
  // Files that failed to parse contribute nothing; say so instead of dropping them silently.
  var warnings = db.getWarnings ? db.getWarnings() : [];
  if (warnings.length) {
    console.warn("wavi: " + warnings.length + " file(s) could not be fully parsed and are missing from the diagram:");
    warnings.slice(0, 10).forEach(function (w) { console.warn("  - " + w); });
    if (warnings.length > 10) console.warn("  ... and " + (warnings.length - 10) + " more");
  }
  console.log("Summary: " + classes.length + " classes, " + relations.length + " relations, " + propertiesCount + " properties, " + methodsCount + " methods.");
  return true;
}

function identifyFiles(fileList, cfg) {
  return fileIdentifier.identifyFiles(fileList, cfg, extensionTypeMap, db);
}

module.exports = { analyze: analyze, onerror: onerror, identifyFiles: identifyFiles };
