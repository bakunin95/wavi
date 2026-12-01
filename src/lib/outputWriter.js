"use strict";
var path = require("path");
var fs = require("fs");
var os = require("os");
var spawnSync = require("child_process").spawnSync;
var _ = require("underscore")._;
var utils = require("../utils/utils");
var graph = require("./graph");
var tree = require("./tree");
var canonical = require("./canonical");
var entryPoints = require("./entryPoints");
var folderDiagrams = require("./folderDiagrams");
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
  // mmdc starts Chrome, which can keep a pipe open after mmdc exits and block spawnSync forever. Output goes to a
  // log file instead of a pipe, and the timeout is a backstop.
  var logFile = path.join(os.tmpdir(), "wavi-mmdc-" + process.pid + ".log");
  var logFd = fs.openSync(logFile, "w");
  var result = spawnSync(mmdcBin, args, {
    stdio: ["ignore", logFd, logFd],
    shell: process.platform === "win32",
    timeout: 120000
  });
  fs.closeSync(logFd);
  var logText = "";
  try { logText = fs.readFileSync(logFile, "utf8"); } catch (e) { /* no log */ }
  try { fs.unlinkSync(logFile); } catch (e) { /* already gone */ }
  if (result.error && result.error.code === "ETIMEDOUT" && fs.existsSync(svgPath)) {
    console.log("SVG written to " + svgPath + " (mermaid-cli did not exit in time and was stopped)");
    return;
  }
  if (result.status === 0 && fs.existsSync(svgPath)) {
    console.log("SVG written to " + svgPath);
  } else {
    var err = logText || (result.error && result.error.message) || "unknown error";
    if (typeof err !== "string") err = String(err);
    if (err.trim()) console.warn("mermaid-cli SVG render failed: " + err.trim());
  }
}

/**
 * Write data.json (the class tree), relations.json, wavi-graph.json, .mmd, .svg and recommendation.md.
 * Every file is written from the canonical model (see canonical.js): relative paths, stable keys and order.
 * @param {Object} options - writeJson, writeJsonIndex, writeRecommendations (requires writeJsonIndex), rootFolder
 * @param {string} websiteTarget - Output path (file or dir); .mmd is written next to it
 * @param {Array} classes - From db.getClasses()
 * @param {Array} relations - From db.getRelations()
 * @returns {Promise<void>}
 */
function escapeHtml(text) {
  return String(text)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/**
 * Write a standalone page that shows the diagram and its Mermaid source. Embeds the SVG when one was rendered;
 * otherwise loads Mermaid from a CDN and draws the diagram in the browser.
 */
function writeHtmlPage(outDir, mermaidName, mermaidText, svgPath) {
  var htmlPath = path.join(outDir, mermaidName.replace(/\.mmd$/i, ".html"));
  // With a rendered SVG the diagram is embedded as markup, so it shows in any viewer, even one that runs no scripts.
  // Without one, Mermaid draws the text in the browser (needs internet access for the Mermaid script).
  var diagram;
  if (fs.existsSync(svgPath)) {
    diagram = fs.readFileSync(svgPath, "utf8").replace(/^<\?xml[^>]*>\s*/, "");
  } else {
    diagram = '<pre class="mermaid">' + escapeHtml(mermaidText) + "</pre>" +
      '<script type="module">import mermaid from "https://cdn.jsdelivr.net/npm/mermaid@11/dist/mermaid.esm.min.mjs";' +
      // maxTextSize: Mermaid's default (50,000 characters) rejects large architectures; mermaid-config.json uses the same limit.
      'mermaid.initialize({ startOnLoad: true, maxTextSize: 500000 });</script>';
  }
  var page = "<!doctype html>\n<html><head><meta charset=\"utf-8\"><title>" + escapeHtml(mermaidName) + "</title>" +
    "<style>body{font-family:sans-serif;margin:24px}.diagram{overflow:auto;border:1px solid #ddd;padding:8px}.diagram svg{max-width:none!important}" +
    "pre.source{background:#f6f8fa;padding:12px;overflow:auto}</style></head><body>" +
    "<h1>" + escapeHtml(mermaidName) + "</h1>" +
    '<div class="diagram">' + diagram + "</div>" +
    "<details><summary>Mermaid source</summary><pre class=\"source\">" + escapeHtml(mermaidText) + "</pre></details>" +
    "</body></html>\n";
  fs.writeFileSync(htmlPath, page, "utf8");
  console.log("HTML page written to " + htmlPath);
}

function write(options, websiteTarget, classes, relations) {
  var writeJson = options.writeJson === true;
  var writeJsonIndex = options.writeJsonIndex === true;
  var outDir = path.dirname(websiteTarget);
  // Create the output folder before anything is written into it (a fresh repo has no docs/ yet).
  try {
    if (outDir) fs.mkdirSync(outDir, { recursive: true });
  } catch (e) {}

  var canon = canonical.canonicalize(classes, relations, options.rootFolder);
  classes = canon.classes;
  relations = canon.relations;
  var mermaidText = graph.createMermaid(options, classes, relations);

  var promises = [];

  if (writeJson) {
    var payload = tree.buildTree(classes, relations, options.rootFolder);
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
  if (options.byFolder === true) {
    folderDiagrams.writeFolderDiagrams(options, outDir, mermaidName, classes, relations);
  }

  return Promise.all(promises).then(function () {
    // Remove an SVG from an earlier run first, so the HTML page never embeds a stale diagram.
    if (fs.existsSync(svgPath)) fs.unlinkSync(svgPath);
    if (options.writeSvg !== false) renderMmdToSvg(mermaidPath, svgPath);
    if (options.writeHtml === true) {
      writeHtmlPage(outDir, mermaidName, mermaidText, svgPath);
    }
    if (options.writeRecommendations === true && writeJsonIndex) {
      return recommendationEngine.runRecommendations({
        outDir: outDir,
        runSourceCodeRules: true,
        entryPaths: options.rootFolder ? entryPoints.findEntryPaths(options.rootFolder) : []
      }).then(function () {});
    }
  });
}

module.exports = { write: write };
