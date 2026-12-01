"use strict";
// Architecture view: the GitDiagram-style summary of a codebase, built from the exact model.
//
// The classDiagram is the exhaustive view: every file and every unit inside it, with every
// member. That is the right thing to commit and check, but it is unreadable at a glance on a
// real codebase (WAVI's own src/ is 56 classes / 637 lines). This view is the opposite trade:
// one node per file, members hidden, files grouped by their top-level folder, edges labelled
// in plain English. Every node and every edge still comes from the parsed model — nothing is
// invented, nothing is sampled. A node that is not in wavi-graph.json is not in this diagram.
//
// Output is a Mermaid flowchart (flowchart TD), not a classDiagram, so it renders the same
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
  return String(text).replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\]/g, "\\]");
}

/** Top-level folder of a file path, or "" for files at the analysed root. */
function groupOf(filePath) {
  var file = String(filePath || "").replace(/\\/g, "/");
  var idx = file.indexOf("/");
  return idx > 0 ? file.slice(0, idx) : "";
}

function groupId(group) {
  if (!group) return "group_root";
  return "group_" + group.replace(/[^A-Za-z0-9]+/g, "_");
}

function typeClass(type) {
  var t = String(type || "").toLowerCase();
  if (t === "js" || t === "jsx") return "archJs";
  if (t === "ts" || t === "tsx") return "archTs";
  if (t === "html") return "archHtml";
  if (t === "css") return "archCss";
  return "archOther";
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

/**
 * Find the GitHub blob base URL for the analysed folder, by walking up to the enclosing
 * git repository. Reads .git/config (remote origin) and .git/HEAD (current branch) from
 * disk only; no git binary, no network. Returns null when there is no git repo, no
 * GitHub remote, or no branch — the diagram is still written, just without click links.
 * @param {string} rootFolder - Analysed folder (absolute or relative)
 * @returns {{ baseUrl: string, gitRoot: string, analysedRel: string } | null}
 */
function resolveGitBase(rootFolder) {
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
  var head = null;
  try { config = fs.readFileSync(path.join(gitDir, "config"), "utf8"); } catch (e) { return null; }
  try { head = fs.readFileSync(path.join(gitDir, "HEAD"), "utf8").trim(); } catch (e) { return null; }

  var branchMatch = head.match(/^ref:\s*refs\/heads\/(.+)$/);
  if (!branchMatch) return null;
  var branch = branchMatch[1];

  // Remote origin URL: https://github.com/owner/repo(.git), git@github.com:owner/repo(.git),
  // or ssh://git@github.com/owner/repo(.git). Only the owner/repo part is kept.
  var urlMatch = config.match(/url\s*=\s*([^\r\n]+)/);
  if (!urlMatch) return null;
  var repoMatch = String(urlMatch[1]).trim().match(/github\.com[/:]([^/\s]+\/[^/\s]+?)(?:\.git)?\s*$/);
  if (!repoMatch) return null;

  var analysedRel = path.relative(gitRoot, path.resolve(String(rootFolder))).replace(/\\/g, "/");
  if (analysedRel === ".") analysedRel = "";
  return {
    baseUrl: "https://github.com/" + repoMatch[1] + "/blob/" + branch,
    gitRoot: gitRoot,
    analysedRel: analysedRel
  };
}

function fileUrl(gitBase, filePath) {
  if (!gitBase) return null;
  var parts = [gitBase.baseUrl];
  if (gitBase.analysedRel) parts.push(gitBase.analysedRel);
  parts.push(String(filePath).replace(/\\/g, "/"));
  return parts.join("/");
}

/**
 * Build the architecture flowchart from the canonical model (same input as graph.createMermaid).
 * @param {Array} classes - Canonical classes (see canonical.js)
 * @param {Array} relations - Canonical relations
 * @param {Object} [options] - { rootFolder } for GitHub click links
 * @returns {string} Mermaid flowchart text, or "" when there are no files to draw
 */
function createArchitectureDiagram(classes, relations, options) {
  var files = (classes || []).filter(function (cls) { return cls.is_global === true; });
  if (!files.length) return "";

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

  var gitBase = resolveGitBase(options && options.rootFolder);

  var lines = [];
  lines.push("%% Generated by WAVI — architecture view: one node per file, every edge is a real reference in the code.");
  lines.push("flowchart TD");
  lines.push("");
  lines.push("    classDef archJs fill:#dbeafe,stroke:#2563eb,stroke-width:1.5px,color:#172554");
  lines.push("    classDef archTs fill:#e0e7ff,stroke:#4f46e5,stroke-width:1.5px,color:#312e81");
  lines.push("    classDef archHtml fill:#fef3c7,stroke:#d97706,stroke-width:1.5px,color:#78350f");
  lines.push("    classDef archCss fill:#dcfce7,stroke:#16a34a,stroke-width:1.5px,color:#14532d");
  lines.push("    classDef archOther fill:#f8fafc,stroke:#334155,stroke-width:1.5px,color:#0f172a");
  lines.push("");

  function nodeLines(node) {
    var summary = capabilities.summarize(node.cls.capabilities || []);
    var subtitle = summary || typeLabel(node.cls.type);
    var label = node.file;
    if (subtitle) label += "<br/>" + cleanLabel(subtitle, 80);
    return '    ' + node.id + '["' + escapeLabel(label) + '"]';
  }

  // Root files first, outside any subgraph; then one subgraph per top-level folder.
  var groups = {};
  nodes.forEach(function (node) {
    var group = groupOf(node.file);
    if (!groups[group]) groups[group] = [];
    groups[group].push(node);
  });

  (groups[""] || []).forEach(function (node) { lines.push(nodeLines(node)); });
  if (groups[""] && groups[""].length) lines.push("");

  Object.keys(groups).sort(compareStrings).forEach(function (group) {
    if (!group) return;
    lines.push("    subgraph " + groupId(group) + '["' + escapeLabel(group) + '"]');
    groups[group].forEach(function (node) { lines.push(nodeLines(node)); });
    lines.push("    end");
    lines.push("");
  });

  edges.forEach(function (edge) {
    lines.push("    " + edge.from + " -->|" + edgeLabel(edge.relationship) + "| " + edge.to);
  });

  nodes.forEach(function (node) {
    var url = fileUrl(gitBase, node.file);
    if (url) lines.push('    click ' + node.id + ' "' + url + '"');
  });

  nodes.forEach(function (node) {
    lines.push("    class " + node.id + " " + typeClass(node.cls.type));
  });

  return lines.join("\n") + "\n";
}

module.exports = {
  createArchitectureDiagram: createArchitectureDiagram,
  edgeLabel: edgeLabel,
  groupOf: groupOf,
  resolveGitBase: resolveGitBase
};
