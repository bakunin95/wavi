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
var textDiagram = require("./textDiagram");
var capabilities = require("./capabilities");
var architectureReport = require("./architectureReport");
var architectureView = require("./architectureView");
var clusters = require("./clusters");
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
 * otherwise draws the diagram in the browser. The page loads Mermaid from a vendored copy next to it
 * (mermaid.min.js, the UMD build copied from the installed mermaid package — one self-contained file) when one
 * is available, so the viewer works offline; only when no installed copy exists does it fall back to the CDN.
 * The viewer lets you zoom (wheel, buttons, double-click) and pan (drag).
 */
function writeHtmlPage(outDir, mermaidName, mermaidText, svgPath) {
  var htmlPath = path.join(outDir, mermaidName.replace(/\.mmd$/i, ".html"));
  // The ESM build is NOT self-contained (it imports 17 MB of chunks), so the viewer uses the UMD build.
  var mermaidScript = '<script type="module">' +
    'import mermaid from "https://cdn.jsdelivr.net/npm/mermaid@11/dist/mermaid.esm.min.mjs";';
  try {
    var installedUmd = require.resolve("mermaid/dist/mermaid.min.js");
    var vendorPath = path.join(outDir, "mermaid.min.js");
    var copy = true;
    try {
      copy = fs.statSync(installedUmd).size !== fs.statSync(vendorPath).size;
    } catch (e) {
      copy = true; // vendor copy missing (or unreadable): write it
    }
    if (copy) fs.copyFileSync(installedUmd, vendorPath);
    mermaidScript = '<script src="./mermaid.min.js"></script><script type="module">' +
      'var mermaid = window.mermaid;';
  } catch (e) {
    // No installed mermaid package (e.g. an npm install without devDependencies):
    // keep the CDN import so the viewer still works when online.
  }
  // Mermaid draws the diagram in the browser from the text, so the page needs JavaScript.
  var style = "*{box-sizing:border-box}html,body{margin:0;height:100%;font-family:system-ui,-apple-system,Segoe UI,sans-serif;" +
    "color:#1f2933;background:#f5f6f8}" +
    "header{display:flex;align-items:center;justify-content:space-between;height:48px;padding:0 16px;background:#fff;" +
    "border-bottom:1px solid #e4e7eb}header h1{font-size:15px;font-weight:600;margin:0}" +
    ".tools button{font:inherit;font-size:14px;min-width:34px;height:30px;margin-left:6px;border:1px solid #cbd2d9;" +
    "background:#fff;border-radius:6px;cursor:pointer}.tools button:hover{background:#f0f4f8}" +
    "#vp{position:absolute;top:48px;left:0;right:0;bottom:0;overflow:hidden;cursor:grab;user-select:none}" +
    "#vp.drag{cursor:grabbing}#stage{position:absolute;left:0;top:0;transform-origin:0 0}" +
    "#stage svg{max-width:none!important;background:#fff}";
  var script = mermaidScript +
    // maxTextSize: Mermaid's default (50,000 characters) rejects large architectures; mermaid-config.json uses the same limit.
    'mermaid.initialize({ startOnLoad: false, maxTextSize: 500000, look: "neo", theme: "base", ' +
    '  themeVariables: { fontFamily: "system-ui, Segoe UI, sans-serif", fontSize: "14px", primaryColor: "#eef3ff",' +
    '    primaryBorderColor: "#5b7bd5", primaryTextColor: "#1f2933", lineColor: "#7b8794", tertiaryColor: "#f5f7fa" } });' +
    'await (async function () { try { await mermaid.run({ querySelector: ".mermaid" }); } ' +
    'catch (e) { console.warn("mermaid render failed", e && (e.message || e)); } })();' +
    'const vp = document.getElementById("vp"), stage = document.getElementById("stage");' +
    'let s = 1, x = 0, y = 0;' +
    'function apply() { stage.style.transform = "translate(" + x + "px," + y + "px) scale(" + s + ")"; }' +
    'function size() { const svg = stage.querySelector("svg"); const vb = svg.viewBox.baseVal; return { w: vb.width, h: vb.height, el: svg }; }' +
    'function fit() { const d = size(); d.el.style.width = d.w + "px"; d.el.style.height = d.h + "px";' +
    '  s = Math.min(vp.clientWidth / d.w, vp.clientHeight / d.h, 1) * 0.98;' +
    '  x = (vp.clientWidth - d.w * s) / 2; y = (vp.clientHeight - d.h * s) / 2; apply(); }' +
    'function zoomAt(px, py, f) { x = px - (px - x) * f; y = py - (py - y) * f; s *= f; apply(); }' +
    'function zoomCenter(f) { zoomAt(vp.clientWidth / 2, vp.clientHeight / 2, f); }' +
    'vp.addEventListener("wheel", function (e) { e.preventDefault(); const r = vp.getBoundingClientRect();' +
    '  zoomAt(e.clientX - r.left, e.clientY - r.top, e.deltaY < 0 ? 1.15 : 1 / 1.15); }, { passive: false });' +
    'let drag = null;' +
    'vp.addEventListener("pointerdown", function (e) { drag = { x: e.clientX, y: e.clientY }; vp.classList.add("drag"); vp.setPointerCapture(e.pointerId); });' +
    'vp.addEventListener("pointermove", function (e) { if (!drag) return; x += e.clientX - drag.x; y += e.clientY - drag.y;' +
    '  drag = { x: e.clientX, y: e.clientY }; apply(); });' +
    'vp.addEventListener("pointerup", function () { drag = null; vp.classList.remove("drag"); });' +
    'vp.addEventListener("dblclick", fit);' +
    'document.getElementById("zin").onclick = function () { zoomCenter(1.25); };' +
    'document.getElementById("zout").onclick = function () { zoomCenter(1 / 1.25); };' +
    'document.getElementById("fit").onclick = fit;' +
    'window.addEventListener("resize", fit);' +
    'fit();' +
    "</script>";
  var page = "<!doctype html>\n<html><head><meta charset=\"utf-8\"><title>" + escapeHtml(mermaidName) + "</title>" +
    // Inline favicon so the browser never requests /favicon.ico (a 404 when
    // the page is served from the dashboard's artifact endpoint).
    "<link rel=\"icon\" href=\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 16 16'%3E%3Crect width='16' height='16' rx='3' fill='%232563eb'/%3E%3C/svg%3E\">" +
    "<style>" + style + "</style></head><body>" +
    "<header><h1>" + escapeHtml(mermaidName.replace(/\.mmd$/i, "")) + "</h1>" +
    '<div class="tools"><button id="zout" title="Zoom out">&minus;</button><button id="zin" title="Zoom in">+</button>' +
    '<button id="fit" title="Fit to window">Fit</button></div></header>' +
    '<div id="vp"><div id="stage"><pre class="mermaid">' + escapeHtml(mermaidText) + "</pre></div></div>" +
    script + "</body></html>\n";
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
    // wavi-graph.json is the machine-readable substrate (diff, rules, MCP):
    // node and edge ids are stable (see stableId.js), so a graph written
    // today can be compared with one written next month. The old positional
    // numbers survive as `key` for readers that used them; nothing in-repo
    // depends on them (all lookups join on id).
    var stableEdgeId = require("./stableId").stableEdgeId;
    var nodeByKey = {};
    classes.forEach(function (cls) { nodeByKey[cls.key] = cls; });
    var indexPayload = {
      schemaVersion: 1,
      nodes: classes.map(function (cls) {
        return {
          id: cls.id,
          key: cls.key,
          name: cls.name,
          type: cls.type,
          file: cls.file,
          path: cls.file || cls.name,
          isGlobal: cls.is_global === true,
          fill: cls.fill,
          cluster: cls.cluster,
          properties: _.unique(cls.properties || []),
          methods: cls.methods || [],
          capabilities: cls.capabilities || [],
          summary: capabilities.summarize(cls.capabilities)
        };
      }),
      edges: relations.map(function (rel) {
        var fromCls = nodeByKey[rel.from];
        var toCls = nodeByKey[rel.to];
        var label = rel.label != null ? rel.label : rel.relationship;
        return {
          id: stableEdgeId(fromCls ? fromCls.id : String(rel.from), toCls ? toCls.id : String(rel.to), rel.relationship, label),
          from: fromCls ? fromCls.id : String(rel.from),
          to: toCls ? toCls.id : String(rel.to),
          relationship: rel.relationship,
          label: label,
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
  if (options.writeArchitecture === true) {
    var architectureText = architectureView.createArchitectureDiagram(classes, relations, options);
    if (architectureText) {
      // Canonical name is -overview.mmd; -architecture.mmd is still written as a
      // deprecated alias, so old workflows, committed files and the comment sync
      // keep working until they migrate.
      var overviewPath = path.join(outDir, mermaidName.replace(/\.mmd$/i, "-overview.mmd"));
      var architecturePath = path.join(outDir, mermaidName.replace(/\.mmd$/i, "-architecture.mmd"));
      promises.push(utils.writefile(overviewPath)(architectureText));
      promises.push(utils.writefile(architecturePath)(architectureText));
      console.log("Overview diagram written to " + overviewPath);
      console.log("Architecture diagram written to " + architecturePath + " (deprecated alias)");
    }
  }
  if (options.writeArchitectureMd === true) {
    var architectureMd = architectureView.createArchitectureMarkdown(classes, relations, options);
    if (architectureMd) {
      var overviewMdPath = path.join(outDir, mermaidName.replace(/\.mmd$/i, "-overview.md"));
      var architectureMdPath = path.join(outDir, mermaidName.replace(/\.mmd$/i, "-architecture.md"));
      promises.push(utils.writefile(overviewMdPath)(architectureMd));
      promises.push(utils.writefile(architectureMdPath)(architectureMd));
      console.log("Overview Markdown written to " + overviewMdPath);
      console.log("Architecture Markdown written to " + architectureMdPath + " (deprecated alias)");
    }
  }
  if (options.writeArchitectureMd === true) {
    var architectureMd = architectureView.createArchitectureMarkdown(classes, relations, options);
    if (architectureMd) {
      var architectureMdPath = path.join(outDir, mermaidName.replace(/\.mmd$/i, "-architecture.md"));
      promises.push(utils.writefile(architectureMdPath)(architectureMd));
      console.log("Architecture Markdown written to " + architectureMdPath);
    }
  }
  if (options.writeClusters === true) {
    var clusterModel = clusters.analyse(classes, relations, { clusters: options.clusterOverrides });
    if (clusterModel.clusters.length) {
      var clusterDiagramPath = path.join(outDir, mermaidName.replace(/\.mmd$/i, "-clusters.mmd"));
      var clusterMarkdownPath = path.join(outDir, mermaidName.replace(/\.mmd$/i, "-clusters.md"));
      var clusterJsonPath = path.join(outDir, mermaidName.replace(/\.mmd$/i, "-clusters.json"));
      promises.push(utils.writefile(clusterDiagramPath)(clusters.renderDiagram(clusterModel)));
      promises.push(utils.writefile(clusterMarkdownPath)(clusters.renderMarkdown(clusterModel, options)));
      promises.push(utils.writefile(clusterJsonPath)(JSON.stringify({
        schemaVersion: 1,
        summary: clusterModel.summary,
        clusters: clusterModel.clusters,
        overrides: clusterModel.overrides,
        shared: clusterModel.shared,
        entryPoints: clusterModel.entryPoints,
        isolated: clusterModel.isolated,
        cycles: clusterModel.cycles,
        spans: clusterModel.spans
      }, null, 2)));
      console.log("Semantic clusters written to " + clusterDiagramPath + " and " + clusterMarkdownPath);
      (clusterModel.overrides.warnings || []).forEach(function (warning) {
        console.error("wavi clusters: " + warning);
      });
    }
  }
  if (options.writeReport !== false) {
    var reportPath = path.join(outDir, mermaidName.replace(/\.mmd$/i, "-report.md"));
    promises.push(utils.writefile(reportPath)(architectureReport.render(classes, relations)));
    console.log("Architecture report written to " + reportPath);
  }
  if (options.writeText === true) {
    var textPath = path.join(outDir, mermaidName.replace(/\.mmd$/i, ".txt"));
    fs.writeFileSync(textPath, textDiagram.renderText(classes, relations), "utf8");
    console.log("Text diagram written to " + textPath);
  }
  if (options.byFolder === true) {
    folderDiagrams.writeFolderDiagrams(options, outDir, mermaidName, classes, relations);
  }

  return Promise.all(promises).then(function () {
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
