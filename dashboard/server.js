"use strict";

var path = require("path");
var fs = require("fs");
var express = require("express");
var spawn = require("child_process").spawn;

var projectRoot = path.resolve(__dirname, "..");
var outDir = path.join(projectRoot, "out", "dashboard");
var publicDir = path.join(__dirname, "public");

/** When set (by the local launcher), use this bin for analysis so we always run this repo's wavi. */
var localBinPath = process.env.WAVI_BIN
  ? process.env.WAVI_BIN
  : path.join(projectRoot, "bin", "wavi");

var app = express();
app.use(express.json());

/** Allowed artifact names (no path traversal). */
var ARTIFACT_NAMES = [
  "wavi.mmd",
  "wavi.svg",
  "wavi.html",
  "mermaid.min.js",
  "wavi-overview.mmd",
  "wavi-overview.md",
  "wavi-clusters.mmd",
  "wavi-clusters.md",
  "wavi-clusters.json",
  "data.json",
  "relations.json",
  "wavi-graph.json",
  "wavi-report.md",
  "recommendation.md"
];

/**
 * Validate folderPath: must be absolute. Optionally restrict to project root or current drive.
 * @param {string} folderPath
 * @returns {{ valid: boolean, resolved: string?, error?: string }}
 */
function validateFolderPath(folderPath) {
  if (!folderPath || typeof folderPath !== "string") {
    return { valid: false, error: "folderPath is required" };
  }
  var resolved = path.resolve(folderPath);
  if (!path.isAbsolute(resolved)) {
    return { valid: false, error: "folderPath must be an absolute path" };
  }
  if (!fs.existsSync(resolved)) {
    return { valid: false, error: "Folder does not exist: " + resolved };
  }
  try {
    var stat = fs.statSync(resolved);
    if (!stat.isDirectory()) {
      return { valid: false, error: "Path is not a directory: " + resolved };
    }
  } catch (e) {
    return { valid: false, error: "Cannot access path: " + (e.message || String(e)) };
  }
  return { valid: true, resolved: resolved };
}

/**
 * POST /api/analyze
 * Body: { folderPath: string }
 * Runs wavi and returns artifact list (URLs the frontend can fetch).
 */
app.post("/api/analyze", function (req, res) {
  var folderPath = req.body && req.body.folderPath;
  var validation = validateFolderPath(folderPath);
  if (!validation.valid) {
    res.status(400).json({ ok: false, error: validation.error });
    return;
  }

  try {
    fs.mkdirSync(outDir, { recursive: true });
  } catch (e) {
    res.status(500).json({ ok: false, error: "Failed to create output dir: " + (e.message || String(e)) });
    return;
  }

  var websiteTarget = path.join(outDir, "wavi.mmd");

  function sendArtifacts() {
    var artifacts = {};
    ARTIFACT_NAMES.forEach(function (name) {
      var p = path.join(outDir, name);
      if (fs.existsSync(p)) {
        artifacts[name] = "/api/artifacts/" + encodeURIComponent(name);
      }
    });
    res.json({ ok: true, artifacts: artifacts });
  }

  function sendError(err) {
    res.status(500).json({ ok: false, error: err.message || String(err) });
  }

  if (process.env.WAVI_BIN) {
    var child = spawn(
      process.execPath,
      [
        localBinPath,
        validation.resolved,
        outDir,
        "--json-index",
        "--no-cache",
        "--json",
        "--recommendations",
        "--html",
        "--no-svg",
        "--overview",
        "--overview-md",
        "--overview-detail",
        "medium",
        "--clusters",
        "--extensions",
        "js,ts,tsx,jsx,html,css"
      ],
      { cwd: projectRoot, stdio: ["ignore", "pipe", "pipe"] }
    );
    var stderr = [];
    child.stderr.on("data", function (chunk) {
      stderr.push(chunk);
    });
    child.on("close", function (code) {
      if (code === 0) {
        sendArtifacts();
      } else {
        var msg = Buffer.concat(stderr).toString("utf8").trim() || "wavi exited with code " + code;
        sendError(new Error(msg));
      }
    });
    child.on("error", function (err) {
      sendError(err);
    });
    return;
  }

  var wavi = require(path.resolve(__dirname, "..", "src", "index.js"));
  var options = {
    writeJson: true,
    writeJsonIndex: true,
    writeRecommendations: true,
    useCache: true,
    progress: false,
    extensions: ["js", "ts", "tsx", "jsx", "html", "css"],
    writeHtml: true,
    writeSvg: false,
    writeArchitecture: true,
    writeArchitectureMd: true,
    architectureDetail: "medium",
    writeClusters: true
  };
  wavi
    .analyze(options, validation.resolved, websiteTarget)
    .then(sendArtifacts)
    .catch(function (err) {
      sendError(err);
    });
});

/**
 * GET /api/artifacts/:name
 * Serves a single artifact file from out/dashboard. Name must be in ARTIFACT_NAMES.
 */
app.get("/api/artifacts/:name", function (req, res) {
  var name = req.params.name;
  if (ARTIFACT_NAMES.indexOf(name) === -1) {
    res.status(404).send("Unknown artifact");
    return;
  }
  var filePath = path.join(outDir, name);
  if (!fs.existsSync(filePath)) {
    res.status(404).send("Artifact not found");
    return;
  }
  var contentType =
    name.endsWith(".json")
      ? "application/json"
      : name.endsWith(".md")
        ? "text/markdown"
        : name.endsWith(".svg")
          ? "image/svg+xml"
          : name.endsWith(".html")
            ? "text/html"
          : name.endsWith(".mmd")
            ? "text/plain"
            : "application/octet-stream";
  res.type(contentType).sendFile(filePath);
});

app.use(express.static(publicDir));

var port = process.env.PORT || 3456;
app.listen(port, "127.0.0.1", function () {
  console.log("Wavi dashboard at http://127.0.0.1:" + port);
});
