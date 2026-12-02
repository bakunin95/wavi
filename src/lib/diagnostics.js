"use strict";
// Diagnostics engine: the first slice of the code-intelligence vision.
//
// Computes architectural diagnostics from the wavi-graph.json we already
// build — no new extraction, just analysis of the existing graph. The output
// is the Diagnostics mode of the explorer, and the input the MCP server and
// the dashboard will query later.
//
// Kinds (all file-level; ids are stable — kind + file — so they can be
// baselined like rules violations later):
//   cycle        — files referencing each other in a circle (reuses
//                  rules.findCycles). error: a circle is never intended.
//   god          — one file doing many unrelated things: many members AND many
//                  distinct behavioural responsibilities. warning.
//   hub          — many files depend on this one (high fan-in). info: a hub is
//                  load-bearing, not wrong — but worth knowing before touching it.
//   coupling     — one file references many others (high fan-out). warning.
//   orphan       — a file with no edges at all: nothing uses it, it uses
//                  nothing. warning.
//   unreferenced — a file nobody imports, that does import others. Dead weight
//                  unless it is an entry point, a page, or a test. warning.
//   cohesion     — one file mixing many behavioural responsibilities. info.
//
// What this deliberately does NOT do (needs more than the file graph):
// member-level dead code (which export is unused) needs a call graph;
// layer violations are already covered by `wavi --rules` (forbid globs);
// the runtime graph needs instrumentation data, not static analysis.
//
// Thresholds are options with defaults, so a team can tune them to the
// codebase instead of living with one project's idea of "too big".

var rulesLib = require("./rules");

// Capability kinds that count as a responsibility — something the file DOES
// (serves routes, talks to the database, caches, calls an external service…).
// Bookkeeping kinds are excluded: export/module/object (structure), selector/
// token/stylesheet/orphan (CSS/HTML facts), htmlTag/htmlId/htmlClass/asset
// (page markup), dom (plumbing). A file's responsibility count is the number
// of distinct kinds from this set on the file node.
var RESPONSIBILITY_KINDS = {
  dialog: true,
  network: true,
  event: true,
  storage: true,
  timer: true,
  navigation: true,
  route: true,
  component: true,
  hook: true,
  cache: true,
  db: true,
  external: true,
  form: true,
  media: true,
  mount: true,
  env: true,
  render: true
};

var DEFAULTS = {
  godMembers: 30,   // a god file has at least this many members…
  godKinds: 3,      // …across at least this many responsibilities.
  hubFanIn: 5,      // a hub is imported by at least this many files.
  couplingFanOut: 10, // high coupling: references at least this many files.
  cohesionKinds: 4  // low cohesion: mixes at least this many responsibilities.
};

function isTestFile(file) {
  return /(^|\/)__tests__\//.test(file) ||
    /(^|\/)tests?\//.test(file) ||
    /\.(test|spec)\.[^.]+$/.test(file);
}

// Conventionally-named mains. A static graph cannot prove a file is the
// runtime entry point, so the heuristic is: bin/ files, pages (served, not
// imported), and the usual main names. The blind spot is real: a genuinely
// dead file called app.js will be missed, and a real entry point with an
// unusual name will be flagged — the message says so, and the hit is a
// prompt to check, not a verdict.
var ENTRY_BASENAMES = { server: true, app: true, main: true, index: true, cli: true, worker: true, "electron-main": true, preload: true };

function isEntryFile(file, type) {
  if (/(^|\/)bin\//.test(file) || type === "html") return true;
  var base = file.split("/").pop().replace(/\.[^.]+$/, "");
  return ENTRY_BASENAMES[base] === true;
}

function filePathOf(node) {
  return (node && (node.file || node.path || node.name)) || "";
}

function memberCount(node) {
  return ((node.methods || []).length) + ((node.properties || []).length);
}

function responsibilityKinds(node) {
  var kinds = {};
  (node.capabilities || []).forEach(function (cap) {
    if (RESPONSIBILITY_KINDS[cap.kind]) kinds[cap.kind] = true;
  });
  return Object.keys(kinds).sort();
}

/**
 * Diagnose a normalised graph (the shape graphDiff.loadGraph returns:
 * { nodes: { id: node }, edges: [...] }).
 * @returns {{ files: number, counts: {error,warning,info}, diagnostics: Array }}
 * Each diagnostic: { id, kind, severity, file, message, metric, files? }.
 */
function diagnose(graph, options) {
  var opts = Object.assign({}, DEFAULTS, options || {});
  var nodes = graph.nodes || {};
  var files = Object.keys(nodes).map(function (id) { return nodes[id]; })
    .filter(function (n) { return n.isGlobal; });
  files.sort(function (a, b) {
    var pa = filePathOf(a), pb = filePathOf(b);
    return pa < pb ? -1 : pa > pb ? 1 : 0;
  });

  var edges = rulesLib.fileEdges(graph);
  var fanIn = {};
  var fanOut = {};
  edges.forEach(function (e) {
    if (!fanOut[e.from]) fanOut[e.from] = {};
    if (!fanIn[e.to]) fanIn[e.to] = {};
    fanOut[e.from][e.to] = true;
    fanIn[e.to][e.from] = true;
  });
  function inCount(file) { return Object.keys(fanIn[file] || {}).length; }
  function outCount(file) { return Object.keys(fanOut[file] || {}).length; }

  var diagnostics = [];
  function add(kind, severity, file, message, metric, extra) {
    var d = {
      id: kind + ":" + file,
      kind: kind,
      severity: severity,
      file: file,
      message: message,
      metric: metric || {}
    };
    if (extra) Object.assign(d, extra);
    diagnostics.push(d);
  }

  // Cycles first: the only error. Reuses the rules engine's detector so a
  // cycle means the same thing here and in `wavi --rules`.
  rulesLib.findCycles(edges).forEach(function (cycle) {
    var loop = cycle.concat([cycle[0]]);
    add("cycle", "error", cycle[0],
      "circular reference: " + loop.join(" -> "),
      { files: cycle.length },
      { id: "cycle:" + cycle.join("|"), files: cycle });
  });

  files.forEach(function (node) {
    var file = filePathOf(node);
    if (!file) return;
    var members = memberCount(node);
    var kinds = responsibilityKinds(node);
    var fanin = inCount(file);
    var fanout = outCount(file);

    if (members >= opts.godMembers && kinds.length >= opts.godKinds) {
      add("god", "warning", file,
        file + " has " + members + " members across " + kinds.length +
        " responsibilities (" + kinds.join(", ") + ") — it does too many unrelated things; consider splitting it",
        { members: members, kinds: kinds.length });
    }

    if (fanin >= opts.hubFanIn) {
      add("hub", "info", file,
        fanin + " files depend on " + file + " — a hub; changes here ripple widely",
        { fanIn: fanin });
    }

    if (fanout >= opts.couplingFanOut) {
      add("coupling", "warning", file,
        file + " references " + fanout + " files (max " + opts.couplingFanOut + ") — high coupling",
        { fanOut: fanout });
    }

    if (fanin === 0 && fanout === 0) {
      // Entries and tests are executed, not imported — a standalone entry
      // (or a test that imports nothing) is not an orphan.
      if (!isEntryFile(file, node.type) && !isTestFile(file)) {
        add("orphan", "warning", file,
          file + " has no references in either direction — nothing uses it, it uses nothing",
          {});
      }
    } else if (fanin === 0 && !isEntryFile(file, node.type) && !isTestFile(file)) {
      add("unreferenced", "warning", file,
        file + " is imported by nothing, but references " + fanout +
        " file" + (fanout === 1 ? "" : "s") + " — dead weight unless it is an entry point",
        { fanOut: fanout });
    }

    // Cohesion is the small-file twin of god: few members, but the
    // responsibilities still do not belong together. God files also match
    // this; the two diagnostics say different things (size vs mixing), so
    // both are reported.
    if (kinds.length >= opts.cohesionKinds) {
      add("cohesion", "info", file,
        file + " mixes " + kinds.length + " responsibilities (" + kinds.join(", ") + ")",
        { kinds: kinds.length });
    }
  });

  var severityRank = { error: 0, warning: 1, info: 2 };
  diagnostics.sort(function (a, b) {
    return (severityRank[a.severity] - severityRank[b.severity]) ||
      (a.file < b.file ? -1 : a.file > b.file ? 1 : 0) ||
      (a.kind < b.kind ? -1 : a.kind > b.kind ? 1 : 0);
  });

  var counts = { error: 0, warning: 0, info: 0 };
  diagnostics.forEach(function (d) { counts[d.severity]++; });

  return { files: files.length, counts: counts, diagnostics: diagnostics };
}

/** Human-readable report: counts first, then one line per diagnostic. */
function formatDiagnostics(report) {
  var total = report.diagnostics.length;
  if (total === 0) {
    return "No diagnostics — " + report.files + " files, nothing flagged.";
  }
  var lines = [total + " diagnostic" + (total === 1 ? "" : "s") + " in " + report.files + " files: " +
    report.counts.error + " error" + (report.counts.error === 1 ? "" : "s") + ", " +
    report.counts.warning + " warning" + (report.counts.warning === 1 ? "" : "s") + ", " +
    report.counts.info + " info."];
  report.diagnostics.forEach(function (d) {
    lines.push(d.severity.toUpperCase() + " " + d.kind + " " + d.file + " — " + d.message);
  });
  return lines.join("\n");
}

module.exports = {
  diagnose: diagnose,
  formatDiagnostics: formatDiagnostics,
  DEFAULTS: DEFAULTS,
  RESPONSIBILITY_KINDS: RESPONSIBILITY_KINDS,
  isTestFile: isTestFile,
  isEntryFile: isEntryFile
};
