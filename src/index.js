"use strict";
var path = require("path");
var _ = require("underscore")._;

var utils = require("./utils/utils");
var configLoader = require("./lib/config");
var cache = require("./lib/cache");
var parserRegistry = require("./parsers/registry");
var db = require("./lib/database");
var fileIdentifier = require("./lib/fileIdentifier");
var parserRunner = require("./lib/parserRunner");
var outputWriter = require("./lib/outputWriter");

/** Extension -> { type, fill } for file identification (data.json / graph). */
var extensionTypeMap = { html: { type: "html", fill: "lightsalmon" }, css: { type: "css", fill: "lightgreen" }, js: { type: "js", fill: "lightyellow" }, ts: { type: "ts", fill: "lightblue" }, tsx: { type: "tsx", fill: "lightblue" }, jsx: { type: "jsx", fill: "lightyellow" }, json: { type: "json", fill: "white" } };

var instance = null;

class Wavi {
  constructor() {
    if (!instance) instance = this;
    return instance;
  }

  async analyze(options, websiteFolder, websiteTarget) {
    websiteFolder = path.resolve(websiteFolder).replace(/\\/g, "/");
    websiteTarget = path.resolve(websiteTarget).replace(/\\/g, "/");

    if (typeof db.reset === "function") {
      db.reset();
    }

    var useCache = options.useCache !== false;
    var showProgress = options.progress === true;

    var cfg = configLoader.loadConfig(websiteFolder, options.configPath);
    if (cfg.extensions && cfg.extensions.length === 0) cfg.extensions = ["js", "html", "css"];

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

      var identifiedFiles = await fileIdentifier.run(allFiles, cfg, extensionTypeMap, db);
      db.setIdentifiedFiles(identifiedFiles);

      var parsers = parserRegistry.getParsers(cfg);
      var toParseSet = {};
      toParse.forEach(function (p) {
        toParseSet[utils.normalizePathForMatch(p)] = true;
      });

      await parserRunner.run(parsers, allFiles, toParseSet, showProgress, db);

      if (useCache && cacheData.next) cache.saveCache(websiteFolder, cacheData.next);
    } catch (err) {
      this.onerror(err);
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

  onerror(err) {
    console.error(err.stack);
  }

  identifyFiles(fileList, cfg) {
    return fileIdentifier.run(fileList, cfg, extensionTypeMap, db);
  }
}

module.exports = new Wavi();
