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

// ---- Live runtime observe ----
var observeLib = require(path.resolve(__dirname, "..", "src", "lib", "observe", "aggregate.js"));
var IS_WIN = process.platform === "win32";
var observe = null; // last run (kept after exit)

function pushObserveLog(run, chunk) {
  String(chunk).split(/\r?\n/).forEach(function (line, i, arr) {
    if (i === arr.length - 1 && line === "") return;
    run.log.push(line);
  });
  if (run.log.length > 200) run.log = run.log.slice(run.log.length - 200);
}

function killObserveTree(run) {
  if (!run || !run.child || run.exited || !run.pid) return;
  try {
    if (IS_WIN) {
      spawn("taskkill", ["/pid", String(run.pid), "/T", "/F"], { stdio: "ignore" });
    } else {
      process.kill(-run.pid, "SIGINT");
    }
  } catch (e) {
    try { run.child.kill(); } catch (e2) { /* ignore */ }
  }
}

function finishObserve(run) {
  var spansFile = path.join(run.out, "spans.jsonl");
  try {
    var spans = fs.existsSync(spansFile) ? observeLib.loadSpans(spansFile) : [];
    var flows = loadObserveFlows(run);
    var report = observeLib.aggregate(spans, flows);
    fs.mkdirSync(run.out, { recursive: true });
    fs.writeFileSync(path.join(run.out, "traces.json"), JSON.stringify(spans, null, 2) + "\n", "utf8");
    var service = path.basename(path.resolve(run.folder));
    try {
      var pkg = JSON.parse(fs.readFileSync(path.join(run.folder, "package.json"), "utf8"));
      if (pkg && pkg.name) service = pkg.name;
    } catch (e) { /* no package.json */ }
    observeLib.writeObserveMd(run.out, report, service);
  } catch (e) {
    run.error = e.message || String(e);
  }
  run.exited = true;
  run.state = "stopped";
  run.stoppedAt = new Date().toISOString();
}

function loadObserveFlows(run) {
  if (run.flows) return run.flows;
  var f = path.join(run.out, "system-graph.json");
  if (!fs.existsSync(f)) return [];
  try {
    run.flows = JSON.parse(fs.readFileSync(f, "utf8")).flows || [];
  } catch (e) {
    return [];
  }
  return run.flows;
}

app.post("/api/observe/start", function (req, res) {
  var folder = req.body && req.body.folder;
  var okDir = false;
  if (folder && typeof folder === "string") {
    try { okDir = fs.statSync(folder).isDirectory(); } catch (e) { okDir = false; }
  }
  if (!okDir) {
    res.status(400).json({ error: "folder is required and must be an existing directory" });
    return;
  }
  if (observe && observe.state === "running") {
    res.status(409).json({ error: "an observe run is already running" });
    return;
  }
  var portNum = Number(req.body.port);
  var validPort = req.body.port !== undefined && req.body.port !== null && isFinite(portNum) &&
    Math.floor(portNum) === portNum && portNum >= 1 && portNum <= 65535;
  var out = path.join(folder, "wavi-observe");
  try {
    var stale = path.join(out, "spans.jsonl");
    if (fs.existsSync(stale)) fs.unlinkSync(stale);
  } catch (e) { /* best effort */ }

  var args = [localBinPath, "observe", folder, out];
  if (validPort) args.push("--port", String(portNum));
  var run = {
    state: "running",
    folder: folder,
    out: out,
    port: validPort ? portNum : null,
    startedAt: new Date().toISOString(),
    stoppedAt: null,
    pid: null,
    log: [],
    flows: null,
    error: null,
    exited: false,
    child: null
  };
  observe = run;
  // The dashboard own PORT must not leak into the observed app.
  var childEnv = Object.assign({}, process.env);
  delete childEnv.PORT;
  var child = spawn(process.execPath, args, {
    cwd: projectRoot,
    env: childEnv,
    stdio: ["ignore", "pipe", "pipe"],
    detached: !IS_WIN
  });
  run.child = child;
  run.pid = child.pid || null;
  child.stdout.on("data", function (c) { pushObserveLog(run, c); });
  child.stderr.on("data", function (c) { pushObserveLog(run, c); });
  child.on("error", function (err) {
    run.error = err.message || String(err);
    if (!run.exited) {
      run.exited = true;
      run.state = "stopped";
      run.stoppedAt = new Date().toISOString();
    }
  });
  child.on("close", function () {
    if (!run.exited) finishObserve(run);
  });
  res.status(202).json({
    running: true,
    folder: folder,
    out: out,
    port: run.port,
    startedAt: run.startedAt,
    pid: run.pid
  });
});

app.get("/api/observe/status", function (req, res) {
  var run = observe;
  if (!run) {
    res.json({
      state: "idle", folder: null, out: null, port: null, startedAt: null, stoppedAt: null,
      pid: null, log: [], flowCount: 0, report: null, error: null
    });
    return;
  }
  var flows = loadObserveFlows(run);
  var report = null;
  try {
    var spansFile = path.join(run.out, "spans.jsonl");
    var spans = fs.existsSync(spansFile) ? observeLib.loadSpans(spansFile) : [];
    report = observeLib.aggregate(spans, flows);
  } catch (e) {
    if (!run.error) run.error = e.message || String(e);
  }
  res.json({
    state: run.state,
    folder: run.folder,
    out: run.out,
    port: run.port,
    startedAt: run.startedAt,
    stoppedAt: run.stoppedAt,
    pid: run.pid,
    log: run.log,
    flowCount: flows.length,
    report: report,
    error: run.error
  });
});

app.post("/api/observe/stop", function (req, res) {
  if (!observe || observe.state !== "running") {
    res.status(409).json({ error: "no observe run is running" });
    return;
  }
  killObserveTree(observe);
  res.status(202).json({ stopping: true });
});

process.on("exit", function () {
  if (observe && observe.state === "running" && observe.pid) {
    try {
      if (IS_WIN) {
        require("child_process").spawnSync("taskkill", ["/pid", String(observe.pid), "/T", "/F"], { stdio: "ignore" });
      } else {
        process.kill(-observe.pid, "SIGINT");
      }
    } catch (e) { /* ignore */ }
  }
});

// ---- Saved project registry ----
var crypto = require("crypto");
var projectsFile = path.join(outDir, "projects.json");

function readProjects() {
  try {
    var data = JSON.parse(fs.readFileSync(projectsFile, "utf8"));
    if (data && Array.isArray(data.projects)) return data.projects;
  } catch (e) { /* missing or unparseable: empty list */ }
  return [];
}

function writeProjects(list) {
  fs.mkdirSync(outDir, { recursive: true });
  var tmp = projectsFile + "." + process.pid + "." + Date.now() + ".tmp";
  fs.writeFileSync(tmp, JSON.stringify({ projects: list }, null, 2), "utf8");
  fs.renameSync(tmp, projectsFile);
}

function pathKey(p) {
  var r = path.resolve(p);
  return process.platform === "win32" ? r.toLowerCase() : r;
}

/** Returns { value } or { error } for a path field. */
function checkProjectPath(raw) {
  if (typeof raw !== "string" || !raw.trim()) return { error: "path is required" };
  var p = raw.trim();
  try {
    if (!fs.statSync(p).isDirectory()) return { error: "path is not a directory" };
  } catch (e) {
    return { error: "path does not exist" };
  }
  return { value: path.resolve(p) };
}

function checkProjectPort(raw) {
  if (raw === null || raw === undefined || raw === "") return { value: null };
  var n = typeof raw === "number" ? raw : (typeof raw === "string" && /^\d+$/.test(raw.trim()) ? Number(raw.trim()) : NaN);
  if (!Number.isInteger(n) || n < 1 || n > 65535) return { error: "port must be an integer between 1 and 65535" };
  return { value: n };
}

function checkProjectName(raw, resolvedPath) {
  var n = typeof raw === "string" ? raw.trim() : "";
  if (!n) return { value: path.basename(resolvedPath) };
  if (n.length > 80) return { error: "name must be at most 80 characters" };
  return { value: n };
}

function pathTaken(list, resolvedPath, exceptId) {
  var key = pathKey(resolvedPath);
  return list.some(function (p) { return p.id !== exceptId && pathKey(p.path) === key; });
}

app.get("/api/projects", function (req, res) {
  var list = readProjects().slice().sort(function (a, b) {
    return String(a.name).toLowerCase().localeCompare(String(b.name).toLowerCase());
  });
  res.json({ projects: list });
});

app.post("/api/projects", function (req, res) {
  var body = req.body || {};
  var pr = checkProjectPath(body.path);
  if (pr.error) return res.status(400).json({ error: pr.error });
  var nr = checkProjectName(body.name, pr.value);
  if (nr.error) return res.status(400).json({ error: nr.error });
  var portR = checkProjectPort(body.port);
  if (portR.error) return res.status(400).json({ error: portR.error });
  var list = readProjects();
  if (pathTaken(list, pr.value, null)) return res.status(409).json({ error: "a project with this path already exists" });
  var now = new Date().toISOString();
  var project = {
    id: crypto.randomUUID(),
    name: nr.value,
    path: pr.value,
    port: portR.value,
    createdAt: now,
    updatedAt: now
  };
  list.push(project);
  try {
    writeProjects(list);
  } catch (e) {
    return res.status(500).json({ error: "could not save projects: " + e.message });
  }
  res.status(201).json(project);
});

app.put("/api/projects/:id", function (req, res) {
  var body = req.body || {};
  var list = readProjects();
  var project = null;
  list.forEach(function (p) { if (p.id === req.params.id) project = p; });
  if (!project) return res.status(404).json({ error: "project not found" });
  var newPath = project.path;
  if (body.path !== undefined) {
    var pr = checkProjectPath(body.path);
    if (pr.error) return res.status(400).json({ error: pr.error });
    newPath = pr.value;
    if (pathTaken(list, newPath, project.id)) return res.status(409).json({ error: "a project with this path already exists" });
  }
  var newName = project.name;
  if (body.name !== undefined) {
    var nr = checkProjectName(body.name, newPath);
    if (nr.error) return res.status(400).json({ error: nr.error });
    newName = nr.value;
  }
  var newPort = project.port;
  if (body.port !== undefined) {
    var portR = checkProjectPort(body.port);
    if (portR.error) return res.status(400).json({ error: portR.error });
    newPort = portR.value;
  }
  project.name = newName;
  project.path = newPath;
  project.port = newPort;
  project.updatedAt = new Date().toISOString();
  try {
    writeProjects(list);
  } catch (e) {
    return res.status(500).json({ error: "could not save projects: " + e.message });
  }
  res.json(project);
});

app.delete("/api/projects/:id", function (req, res) {
  var list = readProjects();
  var next = list.filter(function (p) { return p.id !== req.params.id; });
  if (next.length === list.length) return res.status(404).json({ error: "project not found" });
  try {
    writeProjects(next);
  } catch (e) {
    return res.status(500).json({ error: "could not save projects: " + e.message });
  }
  res.status(204).end();
});

app.use(express.static(publicDir));

var port = process.env.PORT || 3456;
app.listen(port, "127.0.0.1", function () {
  console.log("Wavi dashboard at http://127.0.0.1:" + port);
});
