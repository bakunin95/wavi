// Leaf module: no outgoing imports; provides Mermaid/DOT formatting for the output writer.
var _ = require("underscore")._;
var capabilities = require("./capabilities");

function normalizeId(prefix, value) {
  var base = String(value || "")
    .replace(/[^a-zA-Z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
  if (!base) base = "anonymous";
  return prefix + base;
}

function getStereotype(type) {
  if (!type) return "";
  var t = String(type).toLowerCase();
  if (t === "html") return "HTML";
  if (t === "css") return "CSS";
  if (t === "js" || t === "jsx") return "JavaScript";
  if (t === "ts" || t === "tsx") return "TypeScript";
  if (t === "json") return "JSON";
  if (t === "function") return "JS_SCOPE";
  return t.toUpperCase();
}

function sanitizeMermaidLine(s) {
  if (typeof s !== "string") return String(s);
  // A class body is unquoted text, so characters that the classDiagram grammar
  // reads as structure must be escaped as Mermaid entities: a cache key like
  // session:{sid} otherwise opens a struct and the whole diagram fails to parse
  // (mermaid rejects with a parse error, yet still draws a partial SVG). Escape
  // "#" only when it starts something that looks like an entity (#xxx;) — a CSS
  // hex colour like #ccc is harmless and must stay untouched.
  return s.replace(/[\r\n]/g, " ").replace(/\s+/g, " ").trim().slice(0, 80)
    .replace(/#([A-Za-z0-9]+;)/g, "#35;$1")
    .replace(/"/g, "#quot;")
    .replace(/{/g, "#123;")
    .replace(/}/g, "#125;");
}

function compareStrings(a, b) {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Folder (relative to the analysed root) that holds a class's file, or "" for the root. */
function folderOf(cls) {
  var file = String(cls.file || cls.name || "").replace(/\\/g, "/");
  var idx = file.lastIndexOf("/");
  return idx > 0 ? file.slice(0, idx) : "";
}

/** Mermaid namespace names must be plain words, so the folder path is flattened. */
function namespaceName(folder) {
  return "dir_" + folder.replace(/[^A-Za-z0-9]+/g, "_");
}

/**
 * Format all class blocks for Mermaid. Mutates cls._mermaidId. Returns { lines, byId }.
 *
 * Output depends only on the content of each class, never on its numeric key or on parse order.
 * Blocks are sorted by content and non-file ids get an index within their base name, so the same
 * code always produces the same text. That keeps committed diagrams stable and diff-friendly.
 */
function formatClassBlocks(classes, detail) {
  var byId = {};
  classes.forEach(function (cls) {
    byId[cls.key] = cls;
  });

  var entries = classes.map(function (cls) {
    var isFileLevel = cls.is_global === true;
    var prefix = isFileLevel ? "File_" : "Class_";
    var displayName = (isFileLevel && cls.name) ? cls.name : (cls.name || ("class_" + cls.key));
    var aliasSource = (cls.file || cls.name || ("class_" + cls.key));

    var body = [];
    var stereotype = getStereotype(cls.type);
    if (stereotype) body.push("«" + stereotype + "»");
    // Properties and methods are drawn by default; the short view (--no-detail) shows files and classes only.
    if (detail) {
      // Behaviour first: a file box should say what the file does, not only which names it declares.
      var behaviour = [];
      if (isFileLevel) {
        capabilities.forDiagram(cls.capabilities, 8).forEach(function (line) {
          behaviour.push(sanitizeMermaidLine("+" + line));
        });
      }
      var props = _.unique(cls.properties || []).map(function (p) { return sanitizeMermaidLine(p); });
      var methods = _.unique(cls.methods || []).map(function (m) { return sanitizeMermaidLine(m); });
      body = body.concat(behaviour);
      // Mermaid draws its own line between attributes and methods, but behaviour
      // facts and properties are both attributes — one compartment, no divider.
      // A row of box-drawing dashes renders as a real rule (verified in mmdc),
      // so the sections read as separate instead of one blob.
      if (behaviour.length && props.length) body.push("────────────────────────");
      body = body.concat(props, methods);
    }

    var safeLabel = displayName.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\]/g, "\\]");
    return {
      cls: cls,
      isFileLevel: isFileLevel,
      base: normalizeId(prefix, aliasSource),
      label: safeLabel,
      body: body,
      sortKey: normalizeId(prefix, aliasSource) + "\u0000" + displayName + "\u0000" + body.join("\n")
    };
  });

  entries.sort(function (a, b) { return compareStrings(a.sortKey, b.sortKey); });

  // Group by the folder of each class's file. Files at the analysed root stay outside any namespace.
  var counts = {};
  var rootLines = [];
  var folders = {};
  entries.forEach(function (e) {
    var alias = e.base;
    if (!e.isFileLevel) {
      counts[e.base] = (counts[e.base] || 0) + 1;
      alias = e.base + "_" + counts[e.base];
    }
    e.cls._mermaidId = alias;

    var target = rootLines;
    var indent = "    ";
    var folder = folderOf(e.cls);
    if (folder) {
      if (!folders[folder]) folders[folder] = [];
      target = folders[folder];
      indent = "      ";
    }
    target.push(indent + "class " + alias + '["' + e.label + '"] {');
    e.body.forEach(function (b) { target.push(indent + "  " + b); });
    target.push(indent + "}");
    target.push("");
  });

  var lines = rootLines.slice();
  Object.keys(folders).sort(compareStrings).forEach(function (folder) {
    lines.push("    namespace " + namespaceName(folder) + " {");
    folders[folder].forEach(function (l) { lines.push(l); });
    if (lines[lines.length - 1] === "") lines.pop();
    lines.push("    }");
    lines.push("");
  });

  return { lines: lines, byId: byId };
}

/**
 * Format relation edges for Mermaid, sorted so the output does not depend on discovery order.
 * byId must have _mermaidId set on classes.
 */
function formatRelationLines(relations, byId) {
  var lines = [];
  relations.forEach(function (rel) {
    var fromCls = byId[rel.from];
    var toCls = byId[rel.to];
    if (!fromCls || !toCls) return;
    var fromId = fromCls._mermaidId || normalizeId("Class_", rel.from);
    var toId = toCls._mermaidId || normalizeId("Class_", rel.to);
    var arrow = rel.relationship === "composition" ? "*--" : "-->";
    var label = rel.relationship ? rel.relationship : "relation";
    lines.push("    " + fromId + " " + arrow + " " + toId + " : " + label);
  });
  return lines.sort(compareStrings);
}

module.exports = {
  normalizeId: normalizeId,
  getStereotype: getStereotype,
  sanitizeMermaidLine: sanitizeMermaidLine,
  folderOf: folderOf,
  createMermaid: function (options, classes, relations) {
    // Members are drawn unless the caller asks for the short view (detail: false).
    var classResult = formatClassBlocks(classes, !(options && options.detail === false));
    var relationLines = formatRelationLines(relations, classResult.byId);
    var allLines = ["classDiagram"].concat(classResult.lines).concat(relationLines);
    return allLines.join("\n");
  }
};
