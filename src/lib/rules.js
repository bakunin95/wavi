"use strict";
// Architecture rules: the guardrail. A rules file says what the architecture
// must not do; `wavi --rules` checks the generated graph against it and
// fails CI on violations.
//
//   {
//     "forbid": [
//       { "from": "src/pages/**", "to": "src/server/**",
//         "message": "pages must not import server code" }
//     ],
//     "noCycles": true,
//     "maxFanOut": 8
//   }
//
// - forbid: a file matching `from` must not reference a file matching `to`.
//   Globs: ** crosses folders, * stays inside one folder, ? is one character.
// - noCycles: no circular reference between files.
// - maxFanOut: no file may reference more than N other files.
//
// A baseline file waives known violations so a team can adopt rules without
// fixing everything on day one: { "waived": ["<violation id>", ...] }.
// Violation ids are stable (they name the files and the rule, not a position),
// so a waiver keeps working as the code moves. A waiver that matches nothing
// any more is reported as stale — fix the code, then drop the waiver.

var fs = require("fs");
var edgeLabel = require("./architectureView").edgeLabel;

var MAX_CYCLES = 50;

function globToRegExp(pattern) {
  // **/ matches zero or more folders (so **/*.html also matches c.html);
  // a trailing /** matches the folder itself too (src/** matches src).
  var p = String(pattern)
    .replace(/\*\*\//g, "\u0001")
    .replace(/\/\*\*$/, "\u0002");
  var out = "^";
  for (var i = 0; i < p.length; i++) {
    var ch = p[i];
    if (ch === "\u0001") out += "(?:.*/)?";
    else if (ch === "\u0002") out += "(?:/.*)?";
    else if (ch === "*" && p[i + 1] === "*") { out += ".*"; i++; }
    else if (ch === "*") out += "[^/]*";
    else if (ch === "?") out += "[^/]";
    else out += ch.replace(/[.+^${}()|[\]\\]/g, "\\$&");
  }
  return new RegExp(out + "$");
}

function globMatch(pattern, value) {
  if (pattern == null || value == null) return false;
  return globToRegExp(String(pattern)).test(String(value));
}

function loadJson(filePath, what) {
  var raw;
  try {
    raw = JSON.parse(fs.readFileSync(filePath, "utf8"));
  } catch (err) {
    throw new Error("wavi --rules: cannot read " + what + " " + filePath + ": " + err.message);
  }
  return raw;
}

/** Validate and normalise a rules object (from a file, or inline from an MCP call). */
function normalizeRules(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new Error("wavi --rules: rules must be a JSON object");
  }
  var rules = {
    forbid: Array.isArray(raw.forbid) ? raw.forbid : [],
    noCycles: raw.noCycles === true,
    maxFanOut: typeof raw.maxFanOut === "number" ? raw.maxFanOut : null
  };
  rules.forbid.forEach(function (rule, i) {
    if (!rule || typeof rule.from !== "string" || typeof rule.to !== "string") {
      throw new Error("wavi --rules: forbid[" + i + "] needs string \"from\" and \"to\" globs");
    }
  });
  return rules;
}

function loadRules(filePath) {
  return normalizeRules(loadJson(filePath, "rules file"));
}

/** Validate and normalise a baseline (array, or { "waived": [...] }). */
function normalizeBaseline(raw) {
  var list = Array.isArray(raw) ? raw : (raw && raw.waived);
  if (!Array.isArray(list)) {
    throw new Error("wavi --rules: baseline must be a JSON array or { \"waived\": [...] }");
  }
  return new Set(list.map(String));
}

function loadBaseline(filePath) {
  return normalizeBaseline(loadJson(filePath, "baseline file"));
}

function fileOf(node) {
  return (node && (node.file || node.path || node.name)) || "";
}

/** Lift every edge to its owning files, de-duplicated, self-edges dropped. */
function fileEdges(graph) {
  var seen = {};
  var out = [];
  (graph.edges || []).forEach(function (edge) {
    var fromNode = graph.nodes[edge.from];
    var toNode = graph.nodes[edge.to];
    var fromFile = fileOf(fromNode);
    var toFile = fileOf(toNode);
    if (!fromFile || !toFile || fromFile === toFile) return;
    var key = fromFile + "\u0000" + toFile + "\u0000" + (edge.relationship || "");
    if (seen[key]) return;
    seen[key] = true;
    out.push({ from: fromFile, to: toFile, relationship: edge.relationship, label: edge.label });
  });
  out.sort(function (a, b) {
    return (a.from < b.from ? -1 : a.from > b.from ? 1 : 0) ||
      (a.to < b.to ? -1 : a.to > b.to ? 1 : 0) ||
      (a.relationship < b.relationship ? -1 : a.relationship > b.relationship ? 1 : 0);
  });
  return out;
}

function findCycles(edges) {
  // Link relationships are not dependencies: a page and its stylesheet
  // reference each other by nature (styles + htmlToCss), and navigation
  // links (navigatesTo) are not code references either. Following them
  // turns every page+stylesheet pair into a trivial 2-cycle. Only
  // dependency-like edges (jsImport, composition, htmlToJs, …) can form a
  // real circular dependency. Unknown relationships default to dependencies.
  var LINK_RELATIONSHIPS = { styles: true, htmlToCss: true, navigatesTo: true, renders: true };
  var depEdges = edges.filter(function (e) { return !LINK_RELATIONSHIPS[e.relationship]; });
  var adj = {};
  depEdges.forEach(function (e) {
    if (!adj[e.from]) adj[e.from] = [];
    if (adj[e.from].indexOf(e.to) === -1) adj[e.from].push(e.to);
  });
  Object.keys(adj).forEach(function (f) { adj[f].sort(); });
  var state = {}; // 0 = unvisited, 1 = on stack, 2 = done
  var stack = [];
  var found = {};
  var cycles = [];

  function visit(node) {
    state[node] = 1;
    stack.push(node);
    (adj[node] || []).forEach(function (next) {
      if (cycles.length >= MAX_CYCLES) return;
      if (state[next] === 1) {
        var slice = stack.slice(stack.indexOf(next));
        // Normalise: rotate so the smallest file is first, so the same
        // cycle found from another start is the same cycle.
        var min = 0;
        for (var i = 1; i < slice.length; i++) if (slice[i] < slice[min]) min = i;
        var rotated = slice.slice(min).concat(slice.slice(0, min));
        var key = rotated.join("|");
        if (!found[key]) {
          found[key] = true;
          cycles.push(rotated);
        }
      } else if (!state[next]) {
        visit(next);
      }
    });
    stack.pop();
    state[node] = 2;
  }

  Object.keys(adj).sort().forEach(function (node) {
    if (!state[node]) visit(node);
  });
  return cycles;
}

function evaluateRules(graph, rules, baseline) {
  var waivedIds = baseline || new Set();
  var edges = fileEdges(graph);
  var all = [];

  (rules.forbid || []).forEach(function (rule) {
    edges.forEach(function (edge) {
      if (globMatch(rule.from, edge.from) && globMatch(rule.to, edge.to)) {
        all.push({
          id: "forbid:" + rule.from + ":" + rule.to + ":" + edge.from + ":" + edge.to,
          rule: "forbid",
          message: rule.message || (edge.from + " must not " + edgeLabel(edge.relationship) + " " + edge.to),
          from: edge.from,
          to: edge.to,
          relationship: edge.relationship
        });
      }
    });
  });

  if (rules.noCycles) {
    findCycles(edges).forEach(function (cycle) {
      var loop = cycle.concat([cycle[0]]);
      all.push({
        id: "cycle:" + cycle.join("|"),
        rule: "cycle",
        message: "circular reference: " + loop.join(" -> "),
        from: cycle[0],
        to: cycle[cycle.length - 1],
        files: cycle
      });
    });
  }

  if (typeof rules.maxFanOut === "number") {
    var targets = {};
    edges.forEach(function (edge) {
      if (!targets[edge.from]) targets[edge.from] = {};
      targets[edge.from][edge.to] = true;
    });
    Object.keys(targets).sort().forEach(function (file) {
      var count = Object.keys(targets[file]).length;
      if (count > rules.maxFanOut) {
        all.push({
          id: "fanout:" + file,
          rule: "fanout",
          message: file + " references " + count + " files (max " + rules.maxFanOut + ")",
          from: file,
          count: count
        });
      }
    });
  }

  var seenIds = {};
  var violations = [];
  var waived = [];
  all.forEach(function (v) {
    if (seenIds[v.id]) return;
    seenIds[v.id] = true;
    if (waivedIds.has(v.id)) waived.push(v);
    else violations.push(v);
  });

  var staleWaivers = [];
  waivedIds.forEach(function (id) {
    if (!seenIds[id]) staleWaivers.push(id);
  });
  staleWaivers.sort();

  return { violations: violations, waived: waived, staleWaivers: staleWaivers };
}

function formatViolations(result) {
  var lines = [];
  result.violations.forEach(function (v) { lines.push("FAIL " + v.id + " — " + v.message); });
  result.waived.forEach(function (v) { lines.push("waived " + v.id + " — " + v.message); });
  result.staleWaivers.forEach(function (id) { lines.push("stale waiver (matches nothing any more): " + id); });
  return lines.join("\n");
}

function writeSarif(filePath, result, rulesPath) {
  var rulesMeta = [
    { id: "forbid", name: "ForbiddenReference", shortDescription: { text: "A file references a file its rules forbid." } },
    { id: "cycle", name: "CircularReference", shortDescription: { text: "Files reference each other in a circle." } },
    { id: "fanout", name: "ExcessiveFanOut", shortDescription: { text: "A file references more files than the configured maximum." } }
  ];
  var sarif = {
    version: "2.1.0",
    $schema: "https://json.schemastore.org/sarif-2.1.0.json",
    runs: [{
      tool: {
        driver: {
          name: "wavi",
          informationUri: "https://github.com/bakunin95/wavi",
          rules: rulesMeta
        }
      },
      results: result.violations.map(function (v) {
        return {
          ruleId: v.rule,
          level: "error",
          message: { text: v.message },
          locations: [{
            physicalLocation: {
              artifactLocation: { uri: v.from },
              region: { startLine: 1 }
            }
          }]
        };
      })
    }]
  };
  fs.writeFileSync(filePath, JSON.stringify(sarif, null, 2) + "\n", "utf8");
  return filePath;
}

module.exports = {
  globMatch: globMatch,
  loadRules: loadRules,
  loadBaseline: loadBaseline,
  normalizeRules: normalizeRules,
  normalizeBaseline: normalizeBaseline,
  evaluateRules: evaluateRules,
  formatViolations: formatViolations,
  writeSarif: writeSarif,
  fileEdges: fileEdges,
  findCycles: findCycles
};
