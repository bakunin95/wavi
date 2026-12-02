"use strict";
// Architecture view: the GitDiagram-style summary of a codebase, built from the exact model.
//
// The classDiagram is the exhaustive view: every file and every unit inside it, with every
// member. That is the right thing to commit and check, but it is unreadable at a glance on a
// real codebase (WAVI's own src/ is 56 classes / 637 lines). This view is the readable trade:
// one node per file, files grouped by folder, edges labelled in plain English — and each
// node takes the shape of what it is, so the diagram reads like a system, not a textbook:
// a database is a cylinder, a cache is a stadium, a parser is a parallelogram, everything
// else is a plain box; the colour marks the file type (blue script, green page, violet
// style, amber data). How much each node shows is the detail level (low / medium / high),
// and the same view renders as Markdown (createArchitectureMarkdown) for readers with no
// diagram library at all. Every node, every function and every edge still comes from the
// parsed model — nothing is invented, nothing is sampled. A node that is not in
// wavi-graph.json is not in this diagram, and a function that is not in the code is not
// in a node.
//
// Output is a Mermaid flowchart (flowchart LR), not a classDiagram, so it renders the same
// way in GitHub Markdown, the Mermaid Live Editor and the --html viewer.
var fs = require("fs");
var path = require("path");
var graph = require("./graph");
var capabilities = require("./capabilities");

/** Plain-English label for a file-to-file relationship. Falls back to the raw type. */
var EDGE_LABELS = {
  jsImport: "imports",
  renders: "renders",
  htmlToJs: "loads script",
  htmlToCss: "loads stylesheet",
  navigatesTo: "links to",
  submitsTo: "submits to",
  styles: "styles"
};

function edgeLabel(relationship) {
  return EDGE_LABELS[relationship] || String(relationship || "relation");
}

function compareStrings(a, b) {
  a = a == null ? "" : String(a);
  b = b == null ? "" : String(b);
  return a < b ? -1 : a > b ? 1 : 0;
}

function cleanLabel(text, max) {
  return String(text == null ? "" : text)
    .replace(/[\r\n]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max || 80);
}

function escapeLabel(text) {
  // Quotes become the Mermaid entity, not \" — the backslash form broke
  // mermaid parsing of overview labels (the express/examples overview failed
  // on escaped quotes in CSS font values). #quot; is decoded by the renderer.
  return String(text).replace(/\\/g, "\\\\").replace(/"/g, "#quot;").replace(/\]/g, "\\]");
}

/** Top-level folder of a file path, or "" for files at the analysed root. */
function groupOf(filePath) {
  var file = String(filePath || "").replace(/\\/g, "/");
  var idx = file.indexOf("/");
  return idx > 0 ? file.slice(0, idx) : "";
}

/** Full folder of a file path, or "" for files at the analysed root. */
function folderOf(filePath) {
  var file = String(filePath || "").replace(/\\/g, "/");
  var idx = file.lastIndexOf("/");
  return idx > 0 ? file.slice(0, idx) : "";
}

function groupId(group) {
  if (!group) return "group_root";
  return "group_" + group.replace(/[^A-Za-z0-9]+/g, "_");
}

// One colour per file type, so a node reads as what it is at a glance — blue script,
// green page, violet style, amber data. Folder subgraphs stay as grouping; the colour
// no longer comes from the folder, so the same file keeps its colour in every codebase.
// The palette is the blueprint one: a tinted fill, one strong stroke, dark text.
var TYPE_COLOURS = {
  js: { fill: "#eff6ff", stroke: "#2563eb", text: "#1e3a8a" },
  ts: { fill: "#eff6ff", stroke: "#2563eb", text: "#1e3a8a" },
  html: { fill: "#f0fdf4", stroke: "#16a34a", text: "#14532d" },
  css: { fill: "#f5f3ff", stroke: "#7c3aed", text: "#4c1d95" },
  json: { fill: "#fffbeb", stroke: "#d97706", text: "#78350f" }
};
var OTHER_COLOUR = { fill: "#f8fafc", stroke: "#64748b", text: "#0f172a" };

function typeColour(type) {
  var t = String(type || "").toLowerCase();
  if (t === "jsx") t = "js";
  if (t === "tsx") t = "ts";
  if (TYPE_COLOURS[t]) return { name: "arch" + t.charAt(0).toUpperCase() + t.slice(1), colour: TYPE_COLOURS[t] };
  return { name: "archOther", colour: OTHER_COLOUR };
}

function typeLabel(type) {
  var t = String(type || "").toLowerCase();
  if (t === "js" || t === "jsx") return "JavaScript";
  if (t === "ts" || t === "tsx") return "TypeScript";
  if (t === "html") return "HTML";
  if (t === "css") return "CSS";
  if (t === "json") return "JSON";
  return t ? t.toUpperCase() : "";
}

/** Split a file's stem into words (camelCase and separators count as breaks),
 * so "userDb" is ["user", "db"] and "latest" stays ["latest"] — a substring
 * test would call "latest" a test file and "adblock" a database. */
function fileWords(filePath) {
  var base = String(filePath || "").replace(/\\/g, "/").split("/").pop() || "";
  var stem = base.replace(/\.[^.]+$/, "");
  return stem.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
    .toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
}

/** The one-line name of a role, used as the node's identity line when the file
 * has no behaviour to show. Roles with no label here fall back to the file type. */
var ROLE_LABELS = {
  database: "database",
  cache: "cache",
  parser: "parser",
  server: "server",
  config: "config",
  entry: "entry point",
  test: "test"
};

/**
 * The semantic role of a file: what it *is* in the system, not just its language.
 * The filename decides first — a file called database.js is a database whatever it
 * contains, and a parsers/ folder holds parsers. Capabilities decide second: a file
 * that stores is a store, a file that declares routes is a server. The role decides
 * the node's shape in the diagram and its identity line when it has no behaviour
 * to show — a database.js with no recorded behaviour still says "database" instead
 * of the unhelpful "JavaScript". Returns "code" for a plain file.
 */
function nodeRole(node) {
  var file = String((node && node.file) || "").replace(/\\/g, "/");
  var words = fileWords(file);
  function has(word) { return words.indexOf(word) !== -1; }
  function hasPrefix(prefix) { return words.some(function (w) { return w.indexOf(prefix) === 0; }); }
  if (has("db") || has("database")) return "database";
  if (has("cache") || hasPrefix("cache")) return "cache";
  if (has("parser") || has("parse") || hasPrefix("pars") || /(^|\/)parsers\//.test(file)) return "parser";
  if (has("server") || has("router") || has("routes")) return "server";
  if (has("cli") || has("main") || /(^|\/)bin\//.test(file)) return "entry";
  if (has("config") || hasPrefix("config")) return "config";
  if (has("test") || has("tests") || has("spec") || /(^|\/)(test|tests|__tests__)\//.test(file)) return "test";
  var caps = (node && node.cls && node.cls.capabilities) || [];
  function hasCap(kind) { return caps.some(function (c) { return c.kind === kind; }); }
  if (hasCap("storage")) return "database";
  if (hasCap("route")) return "server";
  return "code";
}

/** Mermaid shape brackets per role: a database is a cylinder, a cache a stadium,
 * a parser a parallelogram (source in, model out). Everything else is a plain box.
 * The label is quoted inside the brackets, like the rectangle form. */
var ROLE_SHAPES = {
  database: { open: '[("', close: '")]' },
  cache: { open: '(["', close: '"])' },
  parser: { open: '[/"', close: '"/]' }
};

/**
 * Find the GitHub blob base URL for the analysed folder, by walking up to the enclosing
 * git repository. Reads .git/config ([remote "origin"] only) and the ref to link to
 * from disk only; no git binary, no network. Returns null when there is no git repo,
 * no GitHub remote, or no ref — the diagram is still written, just without click links.
 *
 * The ref never comes from the checked-out branch: .git/HEAD points at whatever branch
 * (or detached commit) the checkout happens to be on, so links built from it go stale
 * after a merge and differ between a local run and CI — GitHub Actions checks out a
 * detached HEAD, which used to drop the links entirely (the PR comment had none).
 * Instead the ref is, in order:
 *   1. the explicit --git-ref value (e.g. master, or a PR branch);
 *   2. the repo's recorded default branch, from refs/remotes/origin/HEAD.
 * When neither resolves there are no links — the same output on every machine.
 * @param {string} rootFolder - Analysed folder (absolute or relative)
 * @param {string} [gitRef] - Explicit ref to link to (see --git-ref)
 * @returns {{ baseUrl: string, gitRoot: string, analysedRel: string } | null}
 */
function resolveGitBase(rootFolder, gitRef) {
  if (!rootFolder) return null;
  var dir = path.resolve(String(rootFolder));
  var gitDir = null;
  var gitRoot = null;
  for (var i = 0; i < 6; i++) {
    var candidate = path.join(dir, ".git");
    try {
      var stat = fs.statSync(candidate);
      if (stat.isDirectory()) {
        gitDir = candidate;
        gitRoot = dir;
        break;
      }
      if (stat.isFile()) {
        // Worktree / submodule: .git holds "gitdir: <path>".
        var link = fs.readFileSync(candidate, "utf8").trim();
        var m = link.match(/^gitdir:\s*(.+)$/);
        if (m) {
          gitDir = path.resolve(dir, m[1]);
          gitRoot = dir;
          break;
        }
      }
    } catch (e) { /* not here; keep walking up */ }
    var parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  if (!gitDir || !gitRoot) return null;

  var config = null;
  try { config = fs.readFileSync(path.join(gitDir, "config"), "utf8"); } catch (e) { return null; }

  // The ref: explicit --git-ref wins; else the default branch recorded in
  // refs/remotes/origin/HEAD. The checked-out branch is never read.
  var ref = gitRef ? String(gitRef).trim() : "";
  ref = ref.replace(/^refs\/heads\//, "").replace(/^refs\/remotes\/origin\//, "");
  if (!ref) {
    try {
      var headRef = fs.readFileSync(path.join(gitDir, "refs", "remotes", "origin", "HEAD"), "utf8").trim();
      var headMatch = headRef.match(/^ref:\s*refs\/remotes\/origin\/(.+)$/);
      if (headMatch) ref = headMatch[1];
    } catch (e) { /* no recorded default branch; fall through to no links */ }
  }
  if (!ref) return null;

  // Remote origin URL: only the [remote "origin"] section, not the first
  // url = anywhere in the file (another remote's URL would point elsewhere).
  var url = remoteOriginUrl(config);
  if (!url) return null;
  var repoMatch = url.match(/github\.com[/:]([^/\s]+\/[^/\s]+?)(?:\.git)?\s*$/);
  if (!repoMatch) return null;

  var analysedRel = path.relative(gitRoot, path.resolve(String(rootFolder))).replace(/\\/g, "/");
  if (analysedRel === ".") analysedRel = "";
  return {
    baseUrl: "https://github.com/" + repoMatch[1] + "/blob/" + ref,
    gitRoot: gitRoot,
    analysedRel: analysedRel
  };
}

/** The url = line inside the [remote "origin"] section of a git config, or null. */
function remoteOriginUrl(config) {
  var start = config.indexOf('[remote "origin"]');
  if (start === -1) return null;
  var rest = config.slice(start);
  var nextSection = rest.indexOf("\n[", 1);
  var section = nextSection === -1 ? rest : rest.slice(0, nextSection);
  var urlMatch = section.match(/url\s*=\s*([^\r\n]+)/);
  return urlMatch ? urlMatch[1].trim() : null;
}

function fileUrl(gitBase, filePath) {
  if (!gitBase) return null;
  var parts = [gitBase.baseUrl];
  if (gitBase.analysedRel) parts.push(gitBase.analysedRel);
  parts.push(String(filePath).replace(/\\/g, "/"));
  return parts.join("/");
}

/**
 * Detail level for the architecture view: "low" (file + what it is or does),
 * "medium" (plus labelled functions and properties, capped — the default),
 * "high" (plus all functions and properties, labelled, no cap).
 * Throws on an unknown level so a typo fails loudly instead of silently
 * rendering the default.
 */
var MAX_SECTION_ITEMS = 8;
function detailLevel(options) {
  var level = options && options.architectureDetail != null ? String(options.architectureDetail) : "medium";
  if (level !== "low" && level !== "medium" && level !== "high") {
    throw new Error("Unknown architecture detail level: " + level + " (expected low, medium or high)");
  }
  return level;
}

/**
 * The content of one file's node, in the same shape for both renderings
 * (diagram and Markdown): the file path, what it is or does, then its
 * functions and properties under plain labels. Sections are capped at
 * medium detail and complete at high detail; at low detail there are no
 * sections at all.
 * Returns { file, identity, sections: [{ header, items, more, moreWord }] }.
 * "Defines objects (1)" is not behaviour, so it never appears here.
 */
function nodeContent(node, membersByFile, detail) {
  var members = membersByFile[node.file] || { methods: [], properties: [] };
  var content = { file: node.file, identity: "", sections: [] };
  var behaviour = capabilities.forDiagram(node.cls.capabilities || [], 1);
  if (behaviour.length) {
    content.identity = cleanLabel(behaviour[0], 60);
  } else if (ROLE_LABELS[nodeRole(node)]) {
    // A database with no recorded behaviour still says "database" — the role
    // is what the file is, and it beats the bare file type ("JavaScript").
    content.identity = ROLE_LABELS[nodeRole(node)];
  } else {
    content.identity = typeLabel(node.cls.type);
  }
  if (detail === "low") return content;
  function section(header, items, moreWord) {
    if (!items.length) return;
    var shown = detail === "high" ? items : items.slice(0, MAX_SECTION_ITEMS);
    content.sections.push({
      header: header,
      items: shown,
      more: items.length - shown.length,
      moreWord: moreWord
    });
  }
  section("functions:", members.methods, "functions");
  section("properties:", members.properties, "properties");
  return content;
}

/**
 * The shared model behind both renderings (diagram and Markdown): one node
 * per file, file-to-file edges, and each file's functions and properties.
 * Returns { nodes, edges, membersByFile }.
 */
function collectArchitecture(classes, relations) {
  var files = (classes || []).filter(function (cls) { return cls.is_global === true; });

  var byKey = {};
  var byFile = {};
  files.forEach(function (cls) {
    byKey[cls.key] = cls;
    var filePath = String(cls.file || cls.name || "").replace(/\\/g, "/");
    if (filePath && !byFile[filePath]) byFile[filePath] = cls;
  });

  function fileOf(cls) {
    if (!cls) return null;
    if (cls.is_global === true) return cls;
    return byFile[String(cls.file || cls.name || "").replace(/\\/g, "/")] || null;
  }

  // One node per file. Ids reuse the classDiagram ids so the two views can be cross-checked.
  var nodes = files.map(function (cls) {
    var filePath = String(cls.file || cls.name || "").replace(/\\/g, "/");
    return { cls: cls, file: filePath, id: graph.normalizeId("File_", filePath) };
  });
  nodes.sort(function (a, b) { return compareStrings(a.file, b.file); });

  // De-duplicate colliding ids (two paths that differ only in punctuation).
  var seenIds = {};
  nodes.forEach(function (node) {
    var base = node.id;
    var n = 2;
    while (seenIds[node.id]) node.id = base + "_" + (n++);
    seenIds[node.id] = true;
  });
  var nodeByKey = {};
  nodes.forEach(function (node) { nodeByKey[node.cls.key] = node; });

  // File-to-file edges only. Composition is file -> member, so it never survives the
  // collapse; member-to-member edges are lifted to their owning files.
  var edgeSeen = {};
  var edges = [];
  (relations || []).forEach(function (rel) {
    if (rel.relationship === "composition") return;
    var fromFile = fileOf(byKey[rel.from]);
    var toFile = fileOf(byKey[rel.to]);
    if (!fromFile || !toFile || fromFile === toFile) return;
    var fromNode = nodeByKey[fromFile.key];
    var toNode = nodeByKey[toFile.key];
    if (!fromNode || !toNode) return;
    var key = fromNode.id + "\u0000" + toNode.id + "\u0000" + rel.relationship;
    if (edgeSeen[key]) return;
    edgeSeen[key] = true;
    edges.push({ from: fromNode.id, to: toNode.id, relationship: rel.relationship });
  });
  edges.sort(function (a, b) {
    return compareStrings(a.from, b.from) || compareStrings(a.to, b.to) ||
      compareStrings(a.relationship, b.relationship);
  });

  // The functions each file defines: its own methods plus the methods of the classes
  // and objects composed into it (same file). A file that only defines an object
  // literal (var api = { get(), post() }) shows those functions on its own node
  // instead of an empty body. Methods are stored as strings like "+name(params)";
  // the leading visibility sign is dropped here. Each section is capped (see
  // nodeContent): this view is the glanceable one, and a file with 50 constants
  // became a 52-line box of bare names with nothing saying what the box was.
  // The classDiagram is the exhaustive view — everything is listed there.
  function memberName(member) {
    var s = String(member || "");
    if (s.charAt(0) === "+" || s.charAt(0) === "-" || s.charAt(0) === "#") s = s.slice(1);
    return s;
  }
  var membersByFile = {};
  nodes.forEach(function (node) {
    membersByFile[node.file] = { methods: [], properties: [] };
  });
  // Two passes so the file's own members always come before its composed
  // classes' members.
  [true, false].forEach(function (ownOnly) {
    (classes || []).forEach(function (cls) {
      if ((cls.is_global === true) !== ownOnly) return;
      // File classes carry the path in `name`, not `file` — same fallback as the node building above.
      var owner = String(cls.file || cls.name || "").replace(/\\/g, "/");
      var entry = membersByFile[owner];
      if (!entry) return;
      (cls.methods || []).forEach(function (m) {
        var name = memberName(m);
        if (name && entry.methods.indexOf(name) === -1) entry.methods.push(name);
      });
      (cls.properties || []).forEach(function (p) {
        var name = memberName(p);
        if (name && entry.properties.indexOf(name) === -1) entry.properties.push(name);
      });
    });
  });

  return { nodes: nodes, edges: edges, membersByFile: membersByFile };
}

/**
 * Build the architecture flowchart from the canonical model (same input as graph.createMermaid).
 * @param {Array} classes - Canonical classes (see canonical.js)
 * @param {Array} relations - Canonical relations
 * @param {Object} [options] - { rootFolder } for GitHub click links, { gitRef } for the ref the links point at, { architectureDetail }
 * @returns {string} Mermaid flowchart text, or "" when there are no files to draw
 */
function createArchitectureDiagram(classes, relations, options) {
  var collected = collectArchitecture(classes, relations);
  if (!collected.nodes.length) return "";
  var nodes = collected.nodes;
  var edges = collected.edges;
  var membersByFile = collected.membersByFile;
  var detail = detailLevel(options);

  var gitBase = resolveGitBase(options && options.rootFolder, options && options.gitRef);

  var lines = [];
  // Left-to-right, not top-to-bottom: in TD the source pages sit in ranks above the
  // asset folders, so every cross edge spans the whole height and the middle of the
  // diagram is empty air (the sample site rendered mostly blank). In LR the pages
  // sit in a column on the left and the assets in columns on the right, edges stay
  // short and horizontal, and the subgraphs stay compact.
  // useMaxWidth false: render at natural size instead of scaling the whole
  // diagram down to fit its container — scaled-to-fit is unreadable on a
  // big graph. Mermaid itself (mermaid.live, the --html viewer) respects
  // this; whether GitHub's preview does is verified on the PR, not assumed.
  lines.push("%%{init: {\"flowchart\": {\"nodeSpacing\": 16, \"rankSpacing\": 24, \"htmlLabels\": true, \"useMaxWidth\": false}}}%%");
  var detailNote = detail === "low" ? "file + what it is" :
    detail === "high" ? "file + what it is, all functions and properties labelled" :
    "file + what it is, labelled functions and properties (capped at " + MAX_SECTION_ITEMS + " per section; the classDiagram lists everything)";
  lines.push("%% WAVI architecture — " + nodes.length + " files, " + edges.length + " file-to-file edges. Detail: " + detail + " — " + detailNote + ". Every edge is a real reference in the code.");
  lines.push("%% Shapes: [(...)] database · ([...]) cache · [/.../] parser — everything else is code. Colours mark the file type: blue script, green page, violet style, amber data.");
  lines.push("flowchart LR");
  lines.push("");
  // One classDef per file type present, so a node keeps its colour in any codebase.
  var usedTypes = {};
  nodes.forEach(function (node) {
    var tc = typeColour(node.cls.type);
    usedTypes[tc.name] = tc.colour;
  });
  Object.keys(usedTypes).sort(compareStrings).forEach(function (name) {
    var c = usedTypes[name];
    lines.push("    classDef " + name + " fill:" + c.fill + ",stroke:" + c.stroke + ",stroke-width:2px,color:" + c.text);
  });
  lines.push("");

  function nodeLine(node, indent) {
    // Body, always in the same shape so a node reads at a glance — see
    // nodeContent for the shape. The brackets are the node's role: a database
    // is a cylinder, a cache a stadium, a parser a parallelogram, plain code
    // a box. The label is HTML (htmlLabels is on in the init line): a div
    // aligns the text left and <hr/> draws a real rule between the sections —
    // title, what it is, functions, properties. Before, the label was plain
    // centred text with no separators, so the sections ran together into one
    // blob. The rule is styled explicitly (2px slate): the browser-default
    // <hr/> renders as a 1px hairline that is nearly invisible on the pale
    // node fill, in mermaid.live as well as mmdc — and a first styled attempt
    // with `border:0` killed the rule entirely, so it is `border-top` alone.
    // A renderer that strips the style attribute (GitHub sanitises it) still
    // keeps the <hr/> tag; only the alignment and the rule weight fall back.
    var content = nodeContent(node, membersByFile, detail);
    var groups = [[content.file]];
    if (content.identity) groups[0].push(content.identity);
    content.sections.forEach(function (section) {
      var group = [section.header];
      section.items.forEach(function (item) { group.push(item); });
      if (section.more > 0) group.push("+" + section.more + " more " + section.moreWord);
      groups.push(group);
    });
    var label = groups.map(function (group) {
      return group.map(escapeLabel).join("<br/>");
    }).join("<hr style='border-top:2px solid #94a3b8'/>");
    label = "<div style='text-align:left'>" + label + "</div>";
    var shape = ROLE_SHAPES[nodeRole(node)] || { open: '["', close: '"]' };
    return indent + node.id + shape.open + label + shape.close;
  }

  // Folder tree, nested: lib contains lib/recommendationEngine, parsers contains
  // parsers/javascript, and so on. A flat top-level grouping put 28 files in one
  // "lib" box on WAVI's own code; nesting keeps every box readable.
  function folderTree() {
    var root = { name: "", path: "", children: {}, files: [] };
    nodes.forEach(function (node) {
      var parts = folderOf(node.file) ? folderOf(node.file).split("/") : [];
      var cur = root;
      parts.forEach(function (part) {
        if (!cur.children[part]) {
          cur.children[part] = { name: part, path: cur.path ? cur.path + "/" + part : part, children: {}, files: [] };
        }
        cur = cur.children[part];
      });
      cur.files.push(node);
    });
    return root;
  }

  function emitFolder(folder, indent) {
    folder.files.forEach(function (node) { lines.push(nodeLine(node, indent)); });
    Object.keys(folder.children).sort(compareStrings).forEach(function (name) {
      var child = folder.children[name];
      lines.push(indent + "subgraph " + groupId(child.path) + '["' + escapeLabel(name) + '"]');
      emitFolder(child, indent + "    ");
      lines.push(indent + "end");
      lines.push("");
    });
  }

  emitFolder(folderTree(), "    ");

  edges.forEach(function (edge) {
    lines.push("    " + edge.from + " -->|" + edgeLabel(edge.relationship) + "| " + edge.to);
  });

  nodes.forEach(function (node) {
    var url = fileUrl(gitBase, node.file);
    if (url) lines.push('    click ' + node.id + ' "' + url + '"');
  });

  nodes.forEach(function (node) {
    lines.push("    class " + node.id + " " + typeColour(node.cls.type).name);
  });

  return lines.join("\n") + "\n";
}

/**
 * The same architecture view as Markdown: one section per file, grouped by
 * folder, with the same identity line and labelled functions/properties as
 * the diagram, then the edges in plain English. Renders on GitHub with no
 * diagram library, no browser, no SVG — just text — and diffs like any
 * other Markdown file. Same detail levels as the diagram (see detailLevel).
 * File headings link to the file on GitHub when the analysed folder is in
 * a git repo, like the diagram's click links.
 * @param {Array} classes - Canonical classes (see canonical.js)
 * @param {Array} relations - Canonical relations
 * @param {Object} [options] - { rootFolder } for GitHub links, { gitRef } for the ref the links point at, { architectureDetail }
 * @returns {string} Markdown text, or "" when there are no files to list
 */
function createArchitectureMarkdown(classes, relations, options) {
  var collected = collectArchitecture(classes, relations);
  if (!collected.nodes.length) return "";
  var nodes = collected.nodes;
  var edges = collected.edges;
  var detail = detailLevel(options);
  var gitBase = resolveGitBase(options && options.rootFolder, options && options.gitRef);

  var lines = [];
  lines.push("# Architecture");
  lines.push("");
  var detailLine = "Detail: " + detail + " — ";
  if (detail === "low") detailLine += "one line per file saying what it is or does.";
  else if (detail === "medium") detailLine += "what each file is or does, plus its functions and properties (" + MAX_SECTION_ITEMS + " per section).";
  else detailLine += "what each file is or does, plus all of its functions and properties.";
  lines.push(nodes.length + " files, " + edges.length + " file-to-file edges. " + detailLine);
  lines.push("");

  // Files grouped by folder, folders sorted; nodes are already sorted by file.
  var byFolder = {};
  var folders = [];
  nodes.forEach(function (node) {
    var folder = folderOf(node.file) || "(root)";
    if (!byFolder[folder]) { byFolder[folder] = []; folders.push(folder); }
    byFolder[folder].push(node);
  });
  folders.sort(compareStrings);
  folders.forEach(function (folder) {
    lines.push("## " + folder);
    lines.push("");
    byFolder[folder].forEach(function (node) {
      var content = nodeContent(node, collected.membersByFile, detail);
      var url = fileUrl(gitBase, node.file);
      lines.push("### " + (url ? "[" + node.file + "](" + url + ")" : node.file));
      lines.push("");
      if (content.identity) {
        lines.push(content.identity);
        lines.push("");
      }
      content.sections.forEach(function (section) {
        lines.push("**" + section.header + "**");
        lines.push("");
        section.items.forEach(function (item) { lines.push("- " + item); });
        if (section.more > 0) lines.push("- +" + section.more + " more " + section.moreWord);
        lines.push("");
      });
    });
  });

  if (edges.length) {
    lines.push("## Edges");
    lines.push("");
    var nodeById = {};
    nodes.forEach(function (node) { nodeById[node.id] = node.file; });
    edges.forEach(function (edge) {
      lines.push("- " + nodeById[edge.from] + " " + edgeLabel(edge.relationship) + " " + nodeById[edge.to]);
    });
    lines.push("");
  }

  return lines.join("\n");
}

module.exports = {
  createArchitectureDiagram: createArchitectureDiagram,
  createArchitectureMarkdown: createArchitectureMarkdown,
  edgeLabel: edgeLabel,
  groupOf: groupOf,
  folderOf: folderOf,
  nodeRole: nodeRole,
  resolveGitBase: resolveGitBase
};
