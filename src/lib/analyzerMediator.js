"use strict";
var path = require("path");
var utils = require("../utils/utils");
var configLoader = require("./config");
var cache = require("./cache");
var parsersFacade = require("../parsers/facade");
var db = require("./database");
var fileIdentifier = require("./fileIdentifier");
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

  if (typeof db.reset === "function") {
    db.reset();
  }

  var useCache = options.useCache !== false;
  var showProgress = options.progress === true;

  var cfg = configLoader.loadConfig(websiteFolder, options.configPath);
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

    var toParse = allFiles;
    var cacheData = {};
    if (useCache) {
      cacheData.old = cache.loadCache(websiteFolder);
      var result = cache.filesToParse(allFiles, cacheData.old);
      toParse = result.toParse;
      cacheData.next = result.cache;
      if (toParse.length < allFiles.length) {
        console.log("Cache: skipping " + (allFiles.length - toParse.length) + " unchanged files.");
      }
    }

    var identifiedFiles = await fileIdentifier.identifyFiles(allFiles, cfg, extensionTypeMap, db);
    db.setIdentifiedFiles(identifiedFiles);

    var parsers = parsersFacade.getParsers(cfg);
    var toParseSet = {};
    toParse.forEach(function (p) {
      toParseSet[utils.normalizePathForMatch(p)] = true;
    });

    await parsersFacade.runParsers(parsers, allFiles, toParseSet, showProgress, db);

    if (useCache && cacheData.next) cache.saveCache(websiteFolder, cacheData.next);
  } catch (err) {
    onerror(err);
    return;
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
  console.log("Summary: " + classes.length + " classes, " + relations.length + " relations, " + propertiesCount + " properties, " + methodsCount + " methods.");
}

function identifyFiles(fileList, cfg) {
  return fileIdentifier.identifyFiles(fileList, cfg, extensionTypeMap, db);
}

module.exports = { analyze: analyze, onerror: onerror, identifyFiles: identifyFiles };
