"use strict";
var path = require("path");
var fs = require("fs");
var _ = require("underscore")._;

var utils = require("./utils/utils");
var configLoader = require("./lib/config");
var cache = require("./lib/cache");
var parserRegistry = require("./parsers/registry");
var graph = require("./lib/graph");
var db = require("./lib/database");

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

        var writeJson = options.writeJson === true;
        var writeDot = options.writeDot === true; // deprecated, no-op kept for compatibility
        var writeMermaid = options.writeMermaid === true; // deprecated; Mermaid is always written
        var writeJsonIndex = options.writeJsonIndex === true;
        var useCache = options.useCache !== false;
        var showProgress = options.progress === true;

        var cfg = configLoader.loadConfig(websiteFolder, options.configPath);
        if (cfg.extensions && cfg.extensions.length === 0) cfg.extensions = ["js", "html", "css"];

        console.log("Processing website: " + websiteFolder);

        var self = this;
        try {
            utils.startTimer();

            var scanResult = await utils.scanFilesWithTree(websiteFolder, cfg);
            var all_files = scanResult.files;
            var directoryTree = scanResult.tree;
            db.setDirectoryTree(directoryTree);

            var toParse = all_files;
            var cacheData = {};
            if (useCache) {
                cacheData.old = cache.loadCache(websiteFolder);
                var result = cache.filesToParse(all_files, cacheData.old);
                toParse = result.toParse;
                cacheData.next = result.cache;
                if (toParse.length < all_files.length) {
                    console.log("Cache: skipping " + (all_files.length - toParse.length) + " unchanged files.");
                }
            }

            var identifiedFiles = await self.identifyFiles(all_files, cfg);
            db.setIdentifiedFiles(identifiedFiles);

            var parsers = parserRegistry.getParsers(cfg);
            var toParseSet = {};
            toParse.forEach(function (p) {
                var normalized = utils.normalizePathForMatch(p);
                toParseSet[normalized] = true;
            });

            var allClasses = db.getClasses();

            // Build work items for each parser.
            var workByParser = [];
            parsers.forEach(function (parser) {
                var items = [];
                // For HTML/CSS-like parsers, we pass the identified file class object.
                parser.extensions.forEach(function (ext) {
                    if (ext === "js" || ext === "ts" || ext === "tsx" || ext === "jsx") {
                        // JS/TS-style parsers work on file paths.
                        all_files.forEach(function (filePath) {
                            var fileExt = filePath.indexOf(".") > -1 ? filePath.split(".").pop().toLowerCase() : "";
                            var normalizedPath = utils.normalizePathForMatch(filePath);
                            if (fileExt === ext && toParseSet[normalizedPath]) {
                                items.push(filePath);
                            }
                        });
                    } else {
                        // HTML/CSS-like: use the global class objects.
                        var byType = _.where(allClasses, { type: ext });
                        byType.forEach(function (cls) {
                            if (toParseSet[cls.name]) items.push(cls);
                        });
                    }
                });
                if (items.length > 0) {
                    workByParser.push({ parser: parser, items: items });
                }
            });

            var totalParse = 0;
            workByParser.forEach(function (p) { totalParse += p.items.length; });
            var doneCount = 0;

            function wrapProgress(parserOp) {
                return function (item) {
                    return Promise.resolve(parserOp(item)).then(function (r) {
                        doneCount++;
                        if (showProgress) utils.progress(doneCount, totalParse, "Parsing");
                        return r;
                    });
                };
            }

            if (showProgress && totalParse > 0) utils.progress(0, totalParse, "Parsing");

            var allPromises = [];
            workByParser.forEach(function (entry) {
                entry.items.forEach(function (item) {
                    allPromises.push(wrapProgress(entry.parser.parse)(item));
                });
            });
            await Promise.all(allPromises);

            if (showProgress && totalParse > 0) console.log("");

            if (useCache && cacheData.next) cache.saveCache(websiteFolder, cacheData.next);

            var classes = db.getClasses();
            var relations = db.getRelations();

            // Build Mermaid from the in-memory model.
            var mermaidText = graph.createMermaid(options, classes, relations);

            if (writeJson) {
                var outDir = path.dirname(websiteTarget);
                await utils.writefile(path.join(outDir, "data.json"))(JSON.stringify(classes, null, 2));
                await utils.writefile(path.join(outDir, "relations.json"))(JSON.stringify(relations, null, 2));
                console.log("JSON written to " + path.join(outDir, "data.json") + " and relations.json");
            }
            if (writeJsonIndex) {
                var outDirIdx = path.dirname(websiteTarget);
                var indexPayload = {
                    nodes: classes.map(function (cls) {
                        return {
                            id: cls.key,
                            name: cls.name,
                            type: cls.type,
                            file: cls.file,
                            path: cls.file || cls.name,
                            isGlobal: cls.is_global === true,
                            fill: cls.fill,
                            cluster: cls.cluster,
                            properties: _.unique(cls.properties || []),
                            methods: cls.methods || []
                        };
                    }),
                    edges: relations.map(function (rel, i) {
                        return {
                            id: "e" + i,
                            from: rel.from,
                            to: rel.to,
                            relationship: rel.relationship,
                            label: rel.label != null ? rel.label : rel.relationship,
                            cluster: rel.cluster === true
                        };
                    })
                };
                await utils.writefile(path.join(outDirIdx, "wavi-graph.json"))(JSON.stringify(indexPayload, null, 2));
                console.log("Graph index JSON written to " + path.join(outDirIdx, "wavi-graph.json"));
            }

            // Always write Mermaid (.mmd) next to the target.
            var outDirMmd = path.dirname(websiteTarget);
            try {
                if (outDirMmd) {
                    fs.mkdirSync(outDirMmd, { recursive: true });
                }
            } catch (e) { }

            var baseName = path.basename(websiteTarget);
            if (!baseName || baseName === "." || baseName === "..") {
                baseName = "graph.svg";
            }
            var mermaidName = baseName.replace(/\.svg$/i, ".mmd");
            var mermaidPath = path.join(outDirMmd, mermaidName);
            await utils.writefile(mermaidPath)(mermaidText);
            console.log("Mermaid diagram written to " + mermaidPath);

            var classesCount = db.getClasses().length;
            var relationsCount = db.getRelations().length;
            var propertiesCount = 0;
            var methodsCount = 0;
            classes.forEach(function (cls) {
                propertiesCount += (cls.properties && cls.properties.length) || 0;
                methodsCount += (cls.methods && cls.methods.length) || 0;
            });
            utils.stopTimer();
            console.log("Summary: " + classesCount + " classes, " + relationsCount + " relations, " + propertiesCount + " properties, " + methodsCount + " methods.");
        } catch (err) {
            this.onerror(err);
        }
    }

    onerror(err) {
        console.error(err.stack);
    }

    identifyFiles(fileList, cfg) {
        var extensions = (cfg && cfg.extensions) ? cfg.extensions : ["js", "html", "css"];
        return new Promise(function (resolve) {
            var newList = [];
            var ids = 0;
            _.each(fileList, function (item) {
                var ext = item.indexOf(".") > -1 ? item.split(".").pop().toLowerCase() : "";
                var info = extensionTypeMap[ext] || { type: ext || "js", fill: "lightyellow" };
                var type = info.type;
                var color = info.fill;
                var normalizedName = utils.normalizePathForMatch(item);
                var id = db.addClass({ name: normalizedName, fill: color, type: type, cluster: "cluster_" + ids, is_global: true });
                newList.push({ name: normalizedName, id: id, cluster: "cluster_" + ids });
                ids += 1;
            });
            resolve(newList);
        });
    }
}

module.exports = new Wavi();


