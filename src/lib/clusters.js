"use strict";
// Semantic clusters: group files by what imports what, not by which folder they sit in.
//
// This is the view that answers "what is this codebase made of?" without asking the reader to
// trace forty arrows. Files are nodes; imports, page loads and stylesheet links are undirected
// edges; communities come from modularity optimisation (see communities.js). The folder is kept
// as evidence, never as the answer: a cluster that spans folders is the interesting case, and it
// is reported, not hidden.
//
// Everything here is derived from the parsed model. A file that is not in <name>-architecture.*
// is not in a cluster, and a cluster is never named after something the code does not contain.
// The output is deliberately two things: a diagram of clusters and their couplings, and a
// Markdown report that states the evidence (hub, internal edges, shared files, cycles, folder spans).
var path = require("path");
var communities = require("./communities");
var capabilities = require("./capabilities");
var rulesLib = require("./rules");

/** Edge labels in plain English. Kept in step with architectureView.EDGE_LABELS. */
var EDGE_LABELS = {
  jsImport: "imports",
  renders: "renders",
  htmlToJs: "loads script",
  htmlToCss: "loads stylesheet",
  navigatesTo: "links to",
  submitsTo: "submits to",
  styles: "styles"
};

/** File roles, most specific first. The order is also the tie-break when a cluster mixes roles. */
var ROLE_ORDER = ["tests", "schema", "styles", "pages", "ui", "api", "data", "tooling", "config", "core"];

var ROLE_TITLES = {
  tests: "Tests",
  schema: "Database schema",
  styles: "Styles",
  pages: "Pages",
  ui: "UI",
  api: "Server API",
  data: "Data access",
  tooling: "Tooling",
  config: "Configuration",
  core: "Core"
};

var ROLE_SENTENCES = {
  tests: "Exercises the code from the outside.",
  schema: "Defines the stored data and its migrations.",
  styles: "Styles what the app renders.",
  pages: "HTML pages the app serves.",
  ui: "Renders and wires the interface.",
  api: "Handles requests and responses.",
  data: "Reads and writes persisted state.",
  tooling: "Runs outside the app: scripts, build and CLI.",
  config: "Supplies configuration rather than behaviour.",
  core: "Application code that does not fit one role."
};

/** Path segments that say where a file lives, not what a cluster is about. */
var GENERIC_TOKENS = {
  src: true, lib: true, source: true, app: true, apps: true, packages: true, package: true,
  index: true, main: true, mod: true, common: true, shared: true, internal: true,
  core: true, root: true, test: true, tests: true, spec: true, specs: true, __tests__: true,
  dist: true, build: true, out: true, node_modules: true
};

var ACRONYMS = {
  api: "API", ui: "UI", db: "Database", http: "HTTP", https: "HTTPS", js: "JavaScript",
  ts: "TypeScript", css: "CSS", html: "HTML", cli: "CLI", mcp: "MCP", sql: "SQL",
  json: "JSON", ssr: "SSR", ssg: "SSG", whatwg: "WHATWG", javascript: "JavaScript",
  typescript: "TypeScript", node: "Node", npm: "npm", url: "URL", urls: "URLs", id: "ID"
};

var PALETTE = [
  { fill: "#e8eefc", stroke: "#3b5bdb", text: "#1e3a8a" },
  { fill: "#fdf3d7", stroke: "#b45309", text: "#78350f" },
  { fill: "#e6f4ea", stroke: "#2f7d32", text: "#14532d" },
  { fill: "#fde8e8", stroke: "#c81e3a", text: "#7f1d1d" },
  { fill: "#ece9fb", stroke: "#5b4bc4", text: "#312e81" },
  { fill: "#e0f2f1", stroke: "#0f766e", text: "#134e4a" },
  { fill: "#fce7f3", stroke: "#be185d", text: "#831843" },
  { fill: "#f1f5f9", stroke: "#475569", text: "#0f172a" }
];

var MAX_DIAGRAM_FILES = 14;

// A handful of files are imported by most of the codebase (utils, config, a base class). Left at
// full weight they act as glue and pull unrelated modules into one cluster. Edges touching the
// most-imported 15% of files therefore count less when grouping. They still count in full for
// coupling, shared services and everything the report says — only the split is dampened.
var HUB_SHARE = 0.15;
var HUB_WEIGHT = 0.1;

function compareStrings(a, b) {
  a = a == null ? "" : String(a);
  b = b == null ? "" : String(b);
  return a < b ? -1 : a > b ? 1 : 0;
}

function normalisePath(value) {
  return String(value || "").replace(/\\/g, "/").replace(/^\.\//, "");
}

function baseName(file) {
  return path.posix.basename(normalisePath(file));
}

function folderOf(file) {
  var value = normalisePath(file);
  var index = value.lastIndexOf("/");
  return index > 0 ? value.slice(0, index) : "";
}

function escapeLabel(text) {
  return String(text == null ? "" : text)
    .replace(/\\/g, "\\\\")
    .replace(/"/g, "\\\"")
    .replace(/\]/g, "\\]")
    .replace(/[\r\n]+/g, " ");
}

function mermaidId(prefix, value) {
  return prefix + String(value).replace(/[^A-Za-z0-9]+/g, "_").replace(/^_+|_+$/g, "");
}

/**
 * Collapse classes to one node per file and keep only the edges that cross files.
 * Member-to-member edges are lifted to their owning files, exactly as the architecture view does,
 * so both views describe the same graph.
 * @returns {{ nodes: Array, edges: Array }}
 */
function buildFileGraph(classes, relations) {
  var byKey = {};
  var byFile = {};

  (classes || []).forEach(function (cls) {
    var file = normalisePath(cls.file || cls.name);
    if (!file) return;
    byKey[String(cls.key)] = file;
    var record = byFile[file];
    if (!record) {
      record = byFile[file] = {
        file: file,
        type: cls.type || "",
        capabilities: [],
        properties: [],
        methods: [],
        members: [],
        fileLevel: false
      };
    }
    var isFileLevel = cls.is_global === true || normalisePath(cls.name) === file;
    if (isFileLevel && !record.fileLevel) {
      record.fileLevel = true;
      record.type = cls.type || record.type;
      record.capabilities = cls.capabilities || [];
      record.properties = cls.properties || [];
      record.methods = cls.methods || [];
    } else if (cls.name && record.members.indexOf(cls.name) < 0) {
      record.members.push(cls.name);
    }
  });

  var seen = {};
  var edges = [];
  (relations || []).forEach(function (rel) {
    if (rel.relationship === "composition") return;
    var from = byKey[String(rel.from)];
    var to = byKey[String(rel.to)];
    if (!from || !to || from === to) return;
    var relationship = String(rel.relationship || "relation");
    var key = from + "\u0000" + to + "\u0000" + relationship;
    if (seen[key]) return;
    seen[key] = true;
    edges.push({ from: from, to: to, relationship: relationship });
  });

  edges.sort(function (a, b) {
    return compareStrings(a.from, b.from) || compareStrings(a.to, b.to) || compareStrings(a.relationship, b.relationship);
  });

  var nodes = Object.keys(byFile).sort(compareStrings).map(function (file) {
    var record = byFile[file];
    record.members.sort(compareStrings);
    record.role = roleOf(record);
    return record;
  });
  return { nodes: nodes, edges: edges };
}

/** What kind of file this is, from its path first, then its parsed type and behaviour. */
function roleOf(record) {
  var file = record.file.toLowerCase();
  var base = baseName(file);
  var kinds = {};
  (record.capabilities || []).forEach(function (capability) { kinds[capability.kind] = true; });

  if (/(^|\/)(__tests__|tests?|__mocks__|specs?)(\/|$)/.test(file) || /\.(test|spec)\.[a-z0-9]+$/.test(base)) return "tests";
  if (/(^|\/)(migrations?|schema|prisma)(\/|$)/.test(file) || /\.(sql|prisma)$/.test(base)) return "schema";
  if (record.type === "css" || /\.(css|scss|sass|less|styl|pcss)$/.test(base)) return "styles";
  if (record.type === "html" || /\.(html?|xhtml|htm)$/.test(base)) return "pages";
  if (/(^|\/)(components?|ui|views?|screens?|layouts?|widgets?|pages?)(\/|$)/.test(file)) return "ui";
  // A folder named api/ is not a server. "Server API" needs evidence: the file handles
  // requests (a route or network capability) or lives under server/. Without either,
  // the claim falls through — a browser library's api/forms.js is not a server, and
  // the cluster is named from the folder ("API") instead of claiming one.
  if (/(^|\/)(server)(\/|$)/.test(file)) return "api";
  if (/(^|\/)(api|routes?|controllers?|handlers?|endpoints?|middleware)(\/|$)/.test(file) &&
      (kinds.route || kinds.network)) return "api";
  if (/(^|\/)(db|database|data|models?|repositor(y|ies)|stores?|cache|prisma|persistence)(\/|$)/.test(file)) return "data";
  if (/^(db|database|store|cache|model|repository|persistence)([-_.].*)?\.[a-z]+$/.test(base)) return "data";
  if (/(^|\/)(scripts?|bin|tools?|build|ci)(\/|$)/.test(file)) return "tooling";
  if (record.type === "json" || /(^|\/)(config|configs|env)(\/|$)/.test(file) || /\.(json|ya?ml|toml|ini)$/.test(base)) return "config";

  if (kinds.route || kinds.network) return "api";
  if (kinds.component || kinds.hook) return "ui";
  return "core";
}

/**
 * The role a cluster is mostly made of. A tie is broken by the hub's role (the file everything
 * connects through is the best guess at what the group is), then by ROLE_ORDER, so it is stable.
 */
function dominantRole(records, hub) {
  var counts = {};
  records.forEach(function (record) { counts[record.role] = (counts[record.role] || 0) + 1; });
  var best = "core";
  var bestCount = -1;
  ROLE_ORDER.forEach(function (role) {
    var count = counts[role] || 0;
    if (count > bestCount) {
      best = role;
      bestCount = count;
    }
  });

  var hubRecord = records.filter(function (record) { return record.file === hub; })[0];
  if (hubRecord && (counts[hubRecord.role] || 0) === bestCount) return hubRecord.role;
  return best;
}

/** Split "mcpServer", "path_and_file", "HTMLParser" into lower-case words. */
function splitWords(value) {
  return String(value)
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
    .replace(/[^A-Za-z0-9]+/g, " ")
    .split(/\s+/)
    .filter(Boolean);
}

/** "mcpServer" -> "MCP server", "outputWriter" -> "Output writer". Never "Mcpserver". */
function humanName(value) {
  var words = splitWords(value);
  if (!words.length) return "";
  return words.map(function (word, i) {
    var lower = word.toLowerCase();
    if (ACRONYMS[lower]) return ACRONYMS[lower];
    if (i === 0) return lower.charAt(0).toUpperCase() + lower.slice(1);
    return lower;
  }).join(" ");
}

/**
 * Name a cluster from the words its files share. Folder segments count first (where the code
 * lives), then file names (what the code is). Shallow folders win ties, because "parsers" is a
 * better architectural name than "parsers/javascript". A name has to be earned: a token must
 * appear in at least a third of the members, otherwise the cluster is named by its role or hub.
 */
function clusterName(records, role, hub) {
  var presence = {};
  var score = {};
  var display = {};

  function note(token, original, depth, weight) {
    if (!token || token.length < 3 || GENERIC_TOKENS[token] || /^\d+$/.test(token)) return;
    if (!/^[a-z][a-z0-9]*$/.test(token)) return;
    presence[token] = (presence[token] || 0) + 1;
    score[token] = (score[token] || 0) + weight / (depth + 1);
    if (!display[token]) display[token] = original;
  }

  records.forEach(function (record) {
    var seen = {};
    var parts = record.file.split("/");
    parts.pop();
    parts.forEach(function (segment, depth) {
      var key = segment.toLowerCase();
      if (seen[key]) return;
      seen[key] = true;
      note(key, segment, depth, 1);
    });
  });

  // Half the files, not a third: a large mixed group must not take the name of its largest
  // minority ("Parsers" for a pipeline that happens to contain a few parsers).
  var required = Math.max(2, Math.ceil(records.length / 2));
  var best = null;
  Object.keys(presence).sort(compareStrings).forEach(function (token) {
    if (presence[token] < required) return;
    if (!best || presence[token] > presence[best] ||
        (presence[token] === presence[best] && score[token] > score[best])) {
      best = token;
    }
  });

  if (best) return humanName(display[best] || best);
  if (role !== "core") return ROLE_TITLES[role];

  // A big group with no shared folder is the application's core, not a module. Naming it after
  // whichever file happens to have the most internal edges ("Database") would be a guess.
  if (records.length >= 8) return "Application core";

  // A one-word name from the hub is better than a number, but a one-letter file is not a name.
  var hubBase = baseName(hub).replace(/\.[^.]+$/, "");
  if (hubBase.replace(/[^A-Za-z0-9]/g, "").length >= 3) return humanName(hubBase);
  var folder = folderOf(hub).split("/").filter(Boolean).pop();
  if (folder && folder.length >= 3 && !GENERIC_TOKENS[folder]) return humanName(folder);
  return "Cluster";
}

function clusterSentence(records, role) {
  var all = [];
  records.forEach(function (record) {
    (record.capabilities || []).forEach(function (capability) { all.push(capability); });
  });
  var behaviour = capabilities.summarize(all);
  var parts = [ROLE_SENTENCES[role]];
  if (behaviour) parts.push(behaviour);
  return parts.join(" ");
}

/** Internal edges of a cluster, strongest first, as plain sentences. */
function internalEvidence(records, edges) {
  var index = {};
  records.forEach(function (record) { index[record.file] = true; });
  var counts = {};
  edges.forEach(function (edge) {
    if (!index[edge.from] || !index[edge.to]) return;
    var key = edge.from + "\u0000" + edge.to + "\u0000" + edge.relationship;
    counts[key] = (counts[key] || 0) + 1;
  });
  return Object.keys(counts).sort(function (a, b) {
    return counts[b] - counts[a] || compareStrings(a, b);
  }).slice(0, 3).map(function (key) {
    var parts = key.split("\u0000");
    var label = EDGE_LABELS[parts[2]] || parts[2];
    return { from: parts[0], to: parts[1], relationship: parts[2], label: label, count: counts[key] };
  });
}

/**
 * Strongly connected components with more than one file: the cycles. Deterministic (Tarjan),
 * written iteratively so a long import chain cannot overflow the stack.
 */
function findCycles(nodes, edges) {
  var adjacency = {};
  nodes.forEach(function (node) { adjacency[node.file] = []; });
  edges.forEach(function (edge) {
    if (adjacency[edge.from] && adjacency[edge.to]) adjacency[edge.from].push(edge.to);
  });
  Object.keys(adjacency).forEach(function (id) { adjacency[id].sort(compareStrings); });

  var index = 0;
  var indices = {};
  var low = {};
  var onStack = {};
  var stack = [];
  var result = [];

  nodes.forEach(function (node) {
    var root = node.file;
    if (indices[root] !== undefined) return;
    var work = [{ node: root, next: 0 }];
    while (work.length) {
      var frame = work[work.length - 1];
      var v = frame.node;
      if (frame.next === 0) {
        indices[v] = index;
        low[v] = index;
        index++;
        stack.push(v);
        onStack[v] = true;
      }
      if (frame.next < adjacency[v].length) {
        var w = adjacency[v][frame.next];
        frame.next++;
        if (indices[w] === undefined) {
          work.push({ node: w, next: 0 });
        } else if (onStack[w]) {
          low[v] = Math.min(low[v], indices[w]);
        }
        continue;
      }
      work.pop();
      if (work.length) {
        var parent = work[work.length - 1].node;
        low[parent] = Math.min(low[parent], low[v]);
      }
      if (low[v] === indices[v]) {
        var component = [];
        var popped;
        do {
          popped = stack.pop();
          onStack[popped] = false;
          component.push(popped);
        } while (popped !== v);
        if (component.length > 1) result.push(component.sort(compareStrings));
      }
    }
  });

  return result.sort(function (a, b) { return b.length - a.length || compareStrings(a[0], b[0]); });
}

/**
 * Down-weight edges that touch the most-imported files, so infrastructure does not decide the split.
 * The returned edges keep the same shape, plus a `weight` on the dampened ones.
 */
function dampenHubs(nodes, edges) {
  if (!nodes.length || !edges.length) return edges;
  var degree = {};
  nodes.forEach(function (node) { degree[node.file] = 0; });
  edges.forEach(function (edge) {
    degree[edge.from] = (degree[edge.from] || 0) + 1;
    degree[edge.to] = (degree[edge.to] || 0) + 1;
  });
  var values = Object.keys(degree).map(function (file) { return degree[file]; }).sort(function (a, b) { return a - b; });
  var threshold = values[Math.min(values.length - 1, Math.floor(values.length * (1 - HUB_SHARE)))];
  var hubs = {};
  Object.keys(degree).forEach(function (file) {
    if (degree[file] > threshold) hubs[file] = true;
  });
  if (!Object.keys(hubs).length) return edges;
  return edges.map(function (edge) {
    if (!hubs[edge.from] && !hubs[edge.to]) return edge;
    return { from: edge.from, to: edge.to, relationship: edge.relationship, weight: HUB_WEIGHT };
  });
}

/**
 * Build the whole cluster model.
 * @param {Array} classes - Canonical classes
 * @param {Array} relations - Canonical relations
 * @returns {Object} summary, clusters, shared, entryPoints, isolated, cycles, spans
 */

/**
 * Manual regrouping: the escape hatch for a cluster the automatic split gets wrong.
 * The shape lives in wavi.config.json under `clusters.overrides`:
 *
 *   { "clusters": { "overrides": [
 *       { "name": "Checkout", "include": ["src/checkout/**", "src/cart/**"] },
 *       { "from": "Server API", "name": "HTTP routes" },
 *       { "from": "Application core", "include": ["src/admin/**"] }
 *   ] } }
 *
 * - { name, include, exclude? }: carve the matching files into a NEW cluster with that name.
 * - { from, name }: rename the cluster whose auto name is `from` (the name in clusters.md).
 * - { from, include, exclude? }: move the matching files into the cluster named `from`.
 * Overrides apply in order; a file claimed by an earlier override stays there. Bad shapes
 * and empty matches are warnings, never failures — a wrong override must not break the run.
 */
function parseOverrides(rawClusters) {
  var warnings = [];
  var overrides = [];
  if (rawClusters == null) return { overrides: overrides, warnings: warnings };
  var list = rawClusters.overrides;
  if (list === undefined) return { overrides: overrides, warnings: warnings };
  if (!Array.isArray(list)) {
    warnings.push("clusters.overrides must be an array; ignoring it");
    return { overrides: overrides, warnings: warnings };
  }
  list.forEach(function (ov, i) {
    var where = "clusters.overrides[" + i + "]";
    if (!ov || typeof ov !== "object" || Array.isArray(ov)) {
      warnings.push(where + " must be an object; skipping it");
      return;
    }
    var hasInclude = ov.include !== undefined;
    var hasFrom = typeof ov.from === "string" && ov.from.length > 0;
    var hasName = typeof ov.name === "string" && ov.name.length > 0;
    if (hasInclude && !hasName && !hasFrom) {
      warnings.push(where + " moves files but has no name or target cluster; skipping it");
      return;
    }
    if (!hasInclude && !hasFrom) {
      warnings.push(where + " needs include or from; skipping it");
      return;
    }
    if (hasInclude && (!Array.isArray(ov.include) || ov.include.some(function (g) { return typeof g !== "string"; }))) {
      warnings.push(where + ".include must be an array of globs; skipping it");
      return;
    }
    if (ov.exclude !== undefined && (!Array.isArray(ov.exclude) || ov.exclude.some(function (g) { return typeof g !== "string"; }))) {
      warnings.push(where + ".exclude must be an array of globs; skipping it");
      return;
    }
    if (!hasInclude && !hasName) {
      warnings.push(where + " renames nothing (no name); skipping it");
      return;
    }
    overrides.push({
      from: hasFrom ? ov.from : null,
      name: hasName ? ov.name : null,
      include: hasInclude ? ov.include.slice() : null,
      exclude: Array.isArray(ov.exclude) ? ov.exclude.slice() : []
    });
  });
  return { overrides: overrides, warnings: warnings };
}

/** The member with the most edges to other members (ties: first alphabetically). */
function hubFor(members, edges) {
  var inSet = {};
  members.forEach(function (f) { inSet[f] = true; });
  var degree = {};
  members.forEach(function (f) { degree[f] = 0; });
  edges.forEach(function (edge) {
    if (inSet[edge.from] && inSet[edge.to] && edge.from !== edge.to) {
      degree[edge.from]++;
      degree[edge.to]++;
    }
  });
  var best = members.slice().sort(compareStrings)[0] || "";
  members.forEach(function (f) { if (degree[f] > degree[best]) best = f; });
  return best;
}

/**
 * Two clusters can earn the same name (two "Parsers" in different folders). Disambiguate all
 * of them with their hub, so the pair reads "Parsers · JavaScript" / "Parsers · CSS" instead of
 * "Parsers" and "Parsers (2)".
 */
function disambiguateNames(list) {
  var byName = {};
  list.forEach(function (item) {
    (byName[item.name] = byName[item.name] || []).push(item);
  });
  Object.keys(byName).forEach(function (name) {
    if (byName[name].length < 2) return;
    byName[name].forEach(function (item) {
      var hubName = humanName(baseName(item.hub).replace(/\.[^.]+$/, ""));
      var suffix = hubName && hubName.replace(/[^A-Za-z0-9]/g, "").length >= 3 ? hubName : "";
      if (!suffix) {
        var folder = item.folders.filter(function (f) { return f !== ""; }).pop();
        suffix = folder ? humanName(folder.split("/").pop()) : "";
      }
      if (suffix) item.name = name + " · " + suffix;
    });
  });
  var seenNames = {};
  list.forEach(function (item) {
    seenNames[item.name] = (seenNames[item.name] || 0) + 1;
    if (seenNames[item.name] > 1) item.name += " (" + seenNames[item.name] + ")";
  });
}

/**
 * Apply parsed overrides to the Louvain groups, before any cluster record is built — so
 * cohesion, couplings, shared services, entry points and folder spans are all computed from
 * the overridden membership, not patched afterwards. A descriptor is a group with its
 * provisional name/role/hub already computed:
 * { members, hub, role, name, folders, records, source, overridden, humanName }.
 */
function applyOverrides(groups, overrides, nodeByFile, edges) {
  var warnings = [];
  var applied = 0;

  function describe(group) {
    var records = group.members.map(function (file) { return nodeByFile[file]; }).filter(Boolean);
    var folders = {};
    records.forEach(function (record) { folders[folderOf(record.file)] = true; });
    var d = {
      members: group.members.slice(),
      hub: group.hub,
      role: dominantRole(records, group.hub),
      name: "",
      folders: Object.keys(folders).sort(compareStrings),
      records: records,
      source: "auto",
      overridden: false,
      humanName: false
    };
    d.name = clusterName(records, d.role, d.hub);
    return d;
  }

  var descriptors = groups.map(describe);
  disambiguateNames(descriptors);

  var claimed = {};
  var allFiles = Object.keys(nodeByFile).sort(compareStrings);

  function matchedFiles(ov) {
    return allFiles.filter(function (f) {
      if (claimed[f]) return false;
      var included = ov.include.some(function (pattern) { return rulesLib.globMatch(pattern, f); });
      if (!included) return false;
      return !ov.exclude.some(function (pattern) { return rulesLib.globMatch(pattern, f); });
    });
  }

  function refresh(d) {
    var records = d.members.map(function (file) { return nodeByFile[file]; }).filter(Boolean);
    var folders = {};
    records.forEach(function (record) { folders[folderOf(record.file)] = true; });
    d.records = records;
    d.folders = Object.keys(folders).sort(compareStrings);
    d.hub = hubFor(d.members, edges);
    d.role = dominantRole(records, d.hub);
    if (!d.humanName) d.name = clusterName(records, d.role, d.hub);
  }

  overrides.forEach(function (ov) {
    if (ov.include) {
      var matched = matchedFiles(ov);
      if (!matched.length) {
        warnings.push("override \"" + (ov.name || ov.from || "") + "\" matches no unclaimed file; skipping it");
        return;
      }
      var target = null;
      if (ov.from) {
        target = descriptors.filter(function (d) { return d.name === ov.from; })[0];
        if (!target) {
          warnings.push("override \"" + ov.from + "\" names no cluster; skipping it");
          return;
        }
      }
      descriptors.forEach(function (d) {
        var before = d.members.length;
        d.members = d.members.filter(function (f) { return matched.indexOf(f) === -1; });
        if (d.members.length !== before) d.overridden = true;
      });
      matched.forEach(function (f) { claimed[f] = true; });
      if (target) {
        target.members = target.members.concat(matched);
        target.overridden = true;
        refresh(target);
      } else {
        var created = {
          members: matched.slice(),
          hub: "",
          role: "core",
          name: ov.name,
          folders: [],
          records: [],
          source: "override",
          overridden: true,
          humanName: true
        };
        refresh(created);
        descriptors.push(created);
      }
      applied++;
      return;
    }
    var renamed = descriptors.filter(function (d) { return d.name === ov.from; })[0];
    if (!renamed) {
      warnings.push("override \"" + ov.from + "\" names no cluster; skipping it");
      return;
    }
    renamed.name = ov.name;
    renamed.overridden = true;
    renamed.humanName = true;
    applied++;
  });

  // Drop groups emptied by a move, refresh every group whose membership changed, and
  // re-disambiguate: a rename can collide with an existing name.
  descriptors = descriptors.filter(function (d) { return d.members.length > 0; });
  descriptors.forEach(function (d) { if (d.overridden && !d.humanName) refresh(d); });
  disambiguateNames(descriptors);
  return { descriptors: descriptors, applied: applied, warnings: warnings };
}

function overrideMark(cluster) {
  return (cluster.source === "override" || cluster.overridden) ? " [override]" : "";
}

function analyse(classes, relations, options) {
  var graph = buildFileGraph(classes, relations);
  var nodes = graph.nodes;
  var edges = graph.edges;

  var communityInput = nodes.map(function (node) {
    return { id: node.file, sort: node.file };
  });
  var communityEdges = dampenHubs(nodes, edges);
  var split = communities.detectCommunities(communityInput, communityEdges);
  split = communities.splitDisconnected(split, communityInput, edges);
  var rawGroups = communities.groupCommunities(split, communityInput, edges).length;
  // A one-file community is a modularity artefact, not an architecture unit. Fold files that
  // belong to no group into the group they link to most; pairs are kept (canonical + stableId,
  // a parser and its rule handler, and so on, are real modules). Isolated files stay on their own.
  split = communities.mergeSmall(split, communityInput, edges, 2);
  var groups = communities.groupCommunities(split, communityInput, edges);

  var nodeByFile = {};
  nodes.forEach(function (node) { nodeByFile[node.file] = node; });

  var parsed = parseOverrides(options && options.clusters);
  var overrideResult = applyOverrides(groups, parsed.overrides, nodeByFile, edges);
  var descriptors = overrideResult.descriptors;
  var overrideInfo = {
    applied: overrideResult.applied,
    warnings: parsed.warnings.concat(overrideResult.warnings)
  };

  var clusterOf = {};
  var clusters = descriptors.map(function (descriptor, i) {
    var cluster = {
      id: "cluster_" + i,
      index: i,
      name: descriptor.name,
      role: descriptor.role,
      hub: descriptor.hub,
      files: descriptor.members.slice(),
      folders: descriptor.folders.slice(),
      internalEdges: 0,
      dependsOn: [],
      usedBy: [],
      source: descriptor.source
    };
    if (descriptor.overridden) cluster.overridden = true;
    descriptor.members.forEach(function (file) { clusterOf[file] = cluster; });
    return cluster;
  });

  // Coupling: aggregate the file edges into cluster-to-cluster edges. Direction is kept.
  var coupling = {};
  var internal = {};
  edges.forEach(function (edge) {
    var from = clusterOf[edge.from];
    var to = clusterOf[edge.to];
    if (!from || !to) return;
    if (from === to) {
      internal[from.id] = (internal[from.id] || 0) + 1;
      return;
    }
    var key = from.id + "\u0000" + to.id;
    if (!coupling[key]) coupling[key] = { from: from.id, to: to.id, count: 0, relationships: {} };
    coupling[key].count++;
    coupling[key].relationships[edge.relationship] = (coupling[key].relationships[edge.relationship] || 0) + 1;
  });

  var byId = {};
  clusters.forEach(function (cluster) { byId[cluster.id] = cluster; });
  Object.keys(coupling).sort(compareStrings).forEach(function (key) {
    var link = coupling[key];
    var relationships = Object.keys(link.relationships).sort(compareStrings).map(function (relationship) {
      return { relationship: relationship, label: EDGE_LABELS[relationship] || relationship, count: link.relationships[relationship] };
    });
    byId[link.from].dependsOn.push({ cluster: link.to, count: link.count, relationships: relationships });
    byId[link.to].usedBy.push({ cluster: link.from, count: link.count, relationships: relationships });
  });

  clusters.forEach(function (cluster) {
    cluster.internalEdges = internal[cluster.id] || 0;
    var outgoing = cluster.dependsOn.reduce(function (sum, link) { return sum + link.count; }, 0);
    var incoming = cluster.usedBy.reduce(function (sum, link) { return sum + link.count; }, 0);
    var all = cluster.internalEdges + outgoing + incoming;
    cluster.cohesion = all ? Number((cluster.internalEdges / all).toFixed(2)) : 0;
    cluster.records = cluster.files.map(function (file) { return nodeByFile[file]; }).filter(Boolean);
    cluster.description = clusterSentence(cluster.records, cluster.role);
    cluster.evidence = internalEvidence(cluster.records, edges);
    delete cluster.records;
  });

  disambiguateNames(clusters);

  var total = nodes.length;
  var clusterCount = clusters.length;
  var sharedThreshold = Math.max(3, Math.ceil(clusterCount * 0.4));

  var shared = [];
  var entryPoints = [];
  var isolated = [];

  nodes.forEach(function (node) {
    var outgoing = edges.filter(function (edge) { return edge.from === node.file; });
    var incoming = edges.filter(function (edge) { return edge.to === node.file; });
    if (!outgoing.length && !incoming.length) {
      isolated.push(node.file);
      return;
    }
    var own = clusterOf[node.file];
    var importedBy = {};
    incoming.forEach(function (edge) {
      var cluster = clusterOf[edge.from];
      if (cluster && cluster !== own) importedBy[cluster.id] = true;
    });
    var reaches = {};
    outgoing.forEach(function (edge) {
      var cluster = clusterOf[edge.to];
      if (cluster && cluster !== own) reaches[cluster.id] = true;
    });

    // A shared service is imported from many clusters and depends on few: the opposite of an
    // entry point, which is imported by nothing and starts the dependency graph.
    if (!incoming.length && outgoing.length) {
      entryPoints.push({ file: node.file, clusters: Object.keys(reaches).sort(compareStrings), imports: outgoing.length });
    }
    if (Object.keys(importedBy).length >= sharedThreshold && Object.keys(reaches).length <= 2) {
      shared.push({
        file: node.file,
        cluster: own ? own.id : null,
        importedBy: Object.keys(importedBy).sort(compareStrings),
        imports: Object.keys(reaches).sort(compareStrings),
        edges: incoming.length
      });
    }
  });

  shared.sort(function (a, b) { return b.importedBy.length - a.importedBy.length || compareStrings(a.file, b.file); });
  entryPoints.sort(compareStrings);
  isolated.sort(compareStrings);

  // Clusters that cross a folder boundary. This is the finding, not an error: it is the case
  // where "where the file lives" and "what it belongs to" disagree. A folder holding several
  // clusters is not reported, because that is just a folder with several modules in it.
  var spans = clusters.filter(function (cluster) {
    return cluster.folders.filter(function (folder) { return folder !== ""; }).length > 1;
  }).map(function (cluster) {
    return {
      cluster: cluster.id,
      name: cluster.name,
      folders: cluster.folders.filter(function (folder) { return folder !== ""; }),
      files: cluster.files.length
    };
  });

  var cycles = findCycles(nodes, edges);

  return {
    graph: { nodes: nodes, edges: edges },
    split: split,
    summary: {
      files: total,
      clusters: clusterCount,
      rawClusters: rawGroups,
      shared: shared.length,
      sharedThreshold: sharedThreshold,
      entryPoints: entryPoints.length,
      isolated: isolated.length,
      cycles: cycles.length,
      modularity: Number(communities.modularity(split, nodes.map(function (node) { return node.file; }), communityEdges).toFixed(3)),
      spanningClusters: spans.length
    },
    clusters: clusters,
    overrides: overrideInfo,
    shared: shared,
    entryPoints: entryPoints,
    isolated: isolated,
    cycles: cycles,
    spans: spans
  };
}

function relationshipText(link) {
  return link.relationships.map(function (rel) {
    return rel.count + " " + rel.label;
  }).join(", ");
}

function clusterTitle(cluster) {
  return cluster.name + " — " + cluster.files.length + (cluster.files.length === 1 ? " file" : " files");
}

/** The Mermaid flowchart: one subgraph per cluster, files inside, couplings between clusters. */
function renderDiagram(model) {
  if (!model.clusters.length) return "";

  var lines = [];
  lines.push("%%{init: {\"flowchart\": {\"nodeSpacing\": 18, \"rankSpacing\": 32, \"htmlLabels\": true}}}%%");
  lines.push("%% WAVI semantic clusters — " + model.summary.files + " files, " + model.summary.clusters +
    " clusters, " + model.summary.modularity + " modularity. Grouped by what imports what; folders are evidence, not the grouping.");
  lines.push("flowchart LR");
  lines.push("");

  var palette = model.clusters.map(function (cluster, i) { return PALETTE[i % PALETTE.length]; });
  palette.forEach(function (colour, i) {
    lines.push("    classDef cl" + i + " fill:" + colour.fill + ",stroke:" + colour.stroke + ",stroke-width:1.5px,color:" + colour.text);
  });
  lines.push("    classDef shared fill:#f8fafc,stroke:#94a3b8,stroke-dasharray:4 3,color:#334155");
  lines.push("");

  var nodeId = {};
  var used = {};

  function idFor(file) {
    if (nodeId[file]) return nodeId[file];
    var base = mermaidId("f_", file);
    var id = base;
    var n = 2;
    while (used[id]) id = base + "_" + (n++);
    used[id] = true;
    nodeId[file] = id;
    return id;
  }

  // Shared files are moved out of their cluster box so the diagram shows the coupling instead of
  // drawing the same file twice (Mermaid does not allow a node in two subgraphs).
  var sharedSet = {};
  model.shared.forEach(function (item) { sharedSet[item.file] = true; });

  model.clusters.forEach(function (cluster, i) {
    var shown = cluster.files.filter(function (file) { return !sharedSet[file]; });
    var title = cluster.name + " — " + cluster.files.length + (cluster.files.length === 1 ? " file" : " files");
    if (shown.length < cluster.files.length) {
      title += ", " + (cluster.files.length - shown.length) + " shared";
    }
    lines.push("    subgraph " + cluster.id + "[\"" + escapeLabel(title) + "\"]");
    lines.push("        direction TB");
    if (!shown.length) {
      lines.push("        empty_" + cluster.id + "[\"(all files shared)\"]");
    }
    shown.slice(0, MAX_DIAGRAM_FILES).forEach(function (file) {
      lines.push("        " + idFor(file) + "[\"" + escapeLabel(file) + "\"]:::cl" + i);
    });
    if (shown.length > MAX_DIAGRAM_FILES) {
      lines.push("        more_" + cluster.id + "[\"+" + (shown.length - MAX_DIAGRAM_FILES) + " more\"]");
    }
    lines.push("    end");
  });

  if (model.shared.length) {
    lines.push("    subgraph cluster_shared[\"Shared — " + model.shared.length +
      (model.shared.length === 1 ? " file" : " files") + ", imported across clusters\"]");
    lines.push("        direction TB");
    model.shared.forEach(function (item) {
      lines.push("        " + idFor(item.file) + "[\"" + escapeLabel(item.file) + "\"]:::shared");
    });
    lines.push("    end");
  }
  lines.push("");

  // Cluster-to-cluster edges, thinnest first so the heavy couplings read last.
  var links = [];
  model.clusters.forEach(function (cluster) {
    cluster.dependsOn.forEach(function (link) {
      links.push({ from: cluster.id, to: link.cluster, count: link.count, text: relationshipText(link) });
    });
  });
  links.sort(function (a, b) {
    return a.count - b.count || compareStrings(a.from, b.from) || compareStrings(a.to, b.to);
  });
  links.forEach(function (link) {
    lines.push("    " + link.from + " -->|" + escapeLabel(link.text).replace(/\|/g, "/") + "| " + link.to);
  });

  return lines.join("\n") + "\n";
}

function detailsList(files, openAt) {
  var label = files.length + (files.length === 1 ? " file" : " files");
  var body = files.map(function (file) { return "- `" + file + "`"; }).join("\n");
  return "<details" + (openAt && files.length <= openAt ? " open" : "") + ">\n<summary>" + label + "</summary>\n\n" +
    body + "\n\n</details>";
}

/** The Markdown report: the same clusters as text, with the evidence and the outliers. */
function renderMarkdown(model, options) {
  // The output is committed and compared in CI, so nothing machine-specific (an absolute path,
  // a branch name, a timestamp) may appear here.
  var lines = [];
  var summary = model.summary;

  lines.push("# Semantic clusters");
  lines.push("");
  var intro = summary.files + " files, " + summary.clusters + " clusters, modularity " + summary.modularity +
    ". Grouped by what imports what, not by folder.";
  if (summary.spanningClusters) {
    intro += " " + summary.spanningClusters + " of them cross a folder boundary.";
  }
  if (summary.rawClusters > summary.clusters) {
    intro += " " + (summary.rawClusters - summary.clusters) + " one- or two-file communities were folded into the group they import.";
  }
  if (model.overrides && model.overrides.applied) {
    intro += " " + model.overrides.applied + " regrouping override" + (model.overrides.applied === 1 ? "" : "s") + " from wavi.config.json applied.";
  }
  lines.push(intro);
  lines.push("");

  lines.push("## Summary");
  lines.push("");
  lines.push("| Cluster | Files | Role | Cohesion | Depends on | Used by |");
  lines.push("|---|---:|---|---:|---:|---:|");
  model.clusters.forEach(function (cluster) {
    lines.push("| " + cluster.name + overrideMark(cluster) + " | " + cluster.files.length + " | " + ROLE_TITLES[cluster.role] + " | " +
      cluster.cohesion + " | " + cluster.dependsOn.length + " | " + cluster.usedBy.length + " |");
  });
  lines.push("");

  lines.push("## Clusters");
  lines.push("");

  model.clusters.forEach(function (cluster) {
    lines.push("### " + clusterTitle(cluster) + overrideMark(cluster));
    lines.push("");
    var folderList = cluster.folders.filter(function (folder) { return folder !== ""; });
    lines.push("`" + (folderList.length ? folderList.join("`, `") : "(root)") + "` · hub `" + cluster.hub + "`");
    lines.push("");
    lines.push(cluster.description);
    lines.push("");

    if (cluster.evidence.length) {
      lines.push("**Evidence:** " + cluster.evidence.map(function (item) {
        return "`" + item.from + "` → `" + item.to + "` (" + item.label + ")";
      }).join(" · "));
      lines.push("");
    }

    if (cluster.dependsOn.length) {
      lines.push("**Depends on:** " + cluster.dependsOn.map(function (link) {
        var target = model.clusters.filter(function (c) { return c.id === link.cluster; })[0];
        return (target ? target.name : link.cluster) + " (" + relationshipText(link) + ")";
      }).join(" · "));
      lines.push("");
    }
    if (cluster.usedBy.length) {
      lines.push("**Used by:** " + cluster.usedBy.map(function (link) {
        var source = model.clusters.filter(function (c) { return c.id === link.cluster; })[0];
        return (source ? source.name : link.cluster) + " (" + relationshipText(link) + ")";
      }).join(" · "));
      lines.push("");
    }

    lines.push(detailsList(cluster.files, 12));
    lines.push("");
  });

  lines.push("## Shared services");
  lines.push("");
  if (!model.shared.length) {
    lines.push("No file is imported by " + (model.summary.sharedThreshold || 3) + " or more clusters. Nothing is playing the role of a shared utility yet.");
  } else {
    lines.push("Files imported by " + (model.summary.sharedThreshold || 3) + " or more clusters. These are the coupling points to watch: a change here reaches several parts of the app.");
    lines.push("");
    lines.push("| File | Imported by | Home cluster | Reaches |");
    lines.push("|---|---:|---|---:|");
    model.shared.forEach(function (item) {
      var home = model.clusters.filter(function (c) { return c.id === item.cluster; })[0];
      lines.push("| `" + item.file + "` | " + item.importedBy.length + " clusters | " + (home ? home.name : "—") + " | " +
        item.imports.length + " cluster" + (item.imports.length === 1 ? "" : "s") + " |");
    });
  }
  lines.push("");

  lines.push("## Entry points");
  lines.push("");
  if (!model.entryPoints.length) {
    lines.push("Every file is imported by something. There is no obvious root in the import graph.");
  } else {
    model.entryPoints.slice(0, 20).forEach(function (entry) {
      lines.push("- `" + entry.file + "` — nothing imports it; it imports " + entry.imports +
        " file" + (entry.imports === 1 ? "" : "s") +
        (entry.clusters.length ? " in " + entry.clusters.length + " cluster" + (entry.clusters.length === 1 ? "" : "s") : ""));
    });
  }
  lines.push("");

  lines.push("## Outliers");
  lines.push("");
  var isolatedSet = {};
  model.isolated.forEach(function (file) { isolatedSet[file] = true; });
  // A one-file cluster is only worth calling out when it has edges; a file with no edges at all is
  // already in the isolated list below.
  var outliers = model.clusters.filter(function (cluster) {
    return cluster.files.length === 1 && !isolatedSet[cluster.files[0]];
  });
  var weak = model.clusters.filter(function (cluster) {
    return cluster.files.length > 1 && cluster.internalEdges === 0;
  });
  if (!outliers.length && !weak.length && !model.isolated.length) {
    lines.push("None: every cluster has more than one file and at least one internal edge.");
  } else {
    outliers.forEach(function (cluster) {
      lines.push("- `" + cluster.files[0] + "` — on its own; nothing in the code links it to a group.");
    });
    weak.forEach(function (cluster) {
      lines.push("- " + cluster.name + " — " + cluster.files.length + " files with no edge between them.");
    });
    if (model.isolated.length) {
      lines.push("- " + model.isolated.length + " file" + (model.isolated.length === 1 ? "" : "s") +
        " with no import in either direction: " + model.isolated.map(function (f) { return "`" + f + "`"; }).join(", ") +
        ". If these are CLI commands or loaded dynamically, the link lives outside the parsed code.");
    }
  }
  lines.push("");

  lines.push("## Cycles");
  lines.push("");
  if (!model.cycles.length) {
    lines.push("No import cycle found.");
  } else {
    lines.push("Each group can reach every member and be reached from every member:");
    lines.push("");
    model.cycles.forEach(function (cycle) {
      lines.push("- " + cycle.map(function (file) { return "`" + file + "`"; }).join(" ↔ "));
    });
  }
  lines.push("");

  lines.push("## Folder vs cluster");
  lines.push("");
  if (!model.spans.length) {
    lines.push("Every cluster sits inside one folder. The folder tree and the imports agree.");
  } else {
    lines.push("Clusters that cross a folder boundary. Here \"where the file lives\" and \"what it belongs to\" disagree; this is where a folder tree stops explaining the code.");
    lines.push("");
    lines.push("| Cluster | Files | Folders |");
    lines.push("|---|---:|---|");
    model.spans.forEach(function (span) {
      lines.push("| " + span.name + " | " + span.files + " | `" + span.folders.join("`, `") + "` |");
    });
  }
  lines.push("");

  lines.push("## How to read this");
  lines.push("");
  lines.push("- Clusters come from the import graph (modularity optimisation), then every cluster is split into connected parts.");
  lines.push("- Files that form a one-file community are folded into the group they link to most; files with no link at all stay under Outliers.");
  lines.push("- A name is only used when at least half of the files share that word; otherwise the cluster is named by its role or hub.");
  lines.push("- Edges between clusters are counted from real file edges: imports, page loads, stylesheet links.");
  lines.push("- Nothing is inferred from package names, comments or naming conventions alone.");
  if (model.overrides && model.overrides.applied) {
    lines.push("- Clusters marked [override] were regrouped or renamed by `clusters.overrides` in wavi.config.json; everything else is the automatic split.");
  }
  lines.push("");

  return lines.join("\n");
}

module.exports = {
  analyse: analyse,
  buildFileGraph: buildFileGraph,
  renderDiagram: renderDiagram,
  renderMarkdown: renderMarkdown,
  findCycles: findCycles,
  roleOf: roleOf,
  parseOverrides: parseOverrides,
  applyOverrides: applyOverrides,
  hubFor: hubFor,
  disambiguateNames: disambiguateNames
};
