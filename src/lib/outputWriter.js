"use strict";
var path = require("path");
var fs = require("fs");
var spawnSync = require("child_process").spawnSync;
var _ = require("underscore")._;
var utils = require("../utils/utils");
var graph = require("./graph");
var tree = require("./tree");
var recommendationEngine = require("./recommendationEngine");

/**
 * Render .mmd to .svg using mermaid-cli (mmdc) when available.
 * @param {string} mermaidPath - Full path to .mmd file
 * @param {string} svgPath - Full path for .svg output
 */
function renderMmdToSvg(mermaidPath, svgPath) {
  var mmdcBin = path.resolve(__dirname, "..", "..", "node_modules", ".bin", "mmdc");
  if (process.platform === "win32") mmdcBin = mmdcBin + ".cmd";
  try {
    if (!fs.existsSync(mmdcBin)) {
      console.log("Tip: install @mermaid-js/mermaid-cli to generate SVG from .mmd (npm install @mermaid-js/mermaid-cli)");
      return;
    }
  } catch (e) {
    return;
  }
  var configPath = path.resolve(__dirname, "..", "..", "mermaid-config.json");
  var args = ["-i", mermaidPath, "-o", svgPath];
  if (fs.existsSync(configPath)) {
    args.push("-c", configPath);
  }
  var result = spawnSync(mmdcBin, args, {
    stdio: "pipe",
    encoding: "utf8",
    shell: process.platform === "win32"
  });
  if (result.status === 0) {
    console.log("SVG written to " + svgPath);
  } else {
    var err = result.stderr || result.stdout || (result.error && result.error.message) || "unknown error";
    if (typeof err !== "string") err = String(err);
    if (err.trim()) console.warn("mermaid-cli SVG render failed: " + err.trim());
  }
}

/**
 * Mermaid labels and ids are made from file names. Strip the analysed folder so the
 * diagram is the same on every machine (a CI runner and a laptop produce identical text).
 * data.json keeps absolute names.
 */
function relativeToRoot(classes, rootFolder) {
  if (!rootFolder) return classes;
  var root = String(rootFolder).replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase() + "/";
  function strip(value) {
    if (typeof value !== "string" || value.toLowerCase().indexOf(root) !== 0) return value;
    return value.slice(root.length);
  }
  return classes.map(function (cls) {
    var changed = strip(cls.name) !== cls.name || strip(cls.file) !== cls.file;
    if (!changed) return cls;
    return Object.assign({}, cls, { name: strip(cls.name), file: strip(cls.file) });
  });
}

/**
 * Write data.json (the class tree), relations.json, wavi-graph.json, .mmd, .svg and recommendation.md.
 * @param {Object} options - writeJson, writeJsonIndex, writeRecommendations (requires writeJsonIndex)
 * @param {string} websiteTarget - Output path (file or dir); .mmd is written next to it
 * @param {Array} classes - From db.getClasses() (flat view, used for Mermaid and the graph index)
 * @param {Array} relations - From db.getRelations()
 * @param {{ root: Object, relations: Array }} [treeData] - From db.getTree(); built from classes if omitted
 * @returns {Promise<void>}
 */
function write(options, websiteTarget, classes, relations, treeData) {
  var writeJson = options.writeJson === true;
  var writeJsonIndex = options.writeJsonIndex === true;
  var outDir = path.dirname(websiteTarget);
  // Create the output folder before anything is written into it (a fresh repo has no docs/ yet).
  try {
    if (outDir) fs.mkdirSync(outDir, { recursive: true });
  } catch (e) {}
  var mermaidText = graph.createMermaid(options, relativeToRoot(classes, options.rootFolder), relations);

  var promises = [];

  if (writeJson) {
    var payload = treeData || tree.buildTree(classes, relations, options.rootFolder);
    promises.push(
      utils.writefile(path.join(outDir, "data.json"))(JSON.stringify(payload, null, 2)),
      utils.writefile(path.join(outDir, "relations.json"))(JSON.stringify(relations, null, 2))
    );
    console.log("JSON written to " + path.join(outDir, "data.json") + " (tree) and relations.json");
  }

  if (writeJsonIndex) {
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
    promises.push(
      utils.writefile(path.join(outDir, "wavi-graph.json"))(JSON.stringify(indexPayload, null, 2))
    );
    console.log("Graph index JSON written to " + path.join(outDir, "wavi-graph.json"));
  }

  var baseName = path.basename(websiteTarget);
  if (!baseName || baseName === "." || baseName === "..") baseName = "graph.svg";
  var mermaidName = baseName.replace(/\.svg$/i, ".mmd");
  var mermaidPath = path.join(outDir, mermaidName);
  var svgPath = path.join(outDir, mermaidName.replace(/\.mmd$/i, ".svg"));

  promises.push(utils.writefile(mermaidPath)(mermaidText));
  console.log("Mermaid diagram written to " + mermaidPath);

  return Promise.all(promises).then(function () {
    renderMmdToSvg(mermaidPath, svgPath);
    if (options.writeRecommendations === true && writeJsonIndex) {
      return recommendationEngine.runRecommendations({
        outDir: outDir,
        runSourceCodeRules: true
      }).then(function () {});
    }
  });
}

module.exports = { write: write };
