"use strict";
// Server-rendered views (.ejs / .pug): the templates Express `res.render()`
// sends, as first-class nodes in the system map.
//
// Until now the map was blind here: a route that answered with
// `res.render('home', { title })` showed no response step at all, and the
// template files themselves were invisible — 44 Pug views in hackathon-starter,
// the whole EJS views/ dir in simple-full-stack. This module finds the
// templates on disk, reads what each one actually uses (locals, includes,
// layout), and joins them to the routes that render them, so the map can
// answer "which page does GET /login render?" and flag a template that uses
// a local no route passes, or a render of a template that does not exist.
//
// Everything here is heuristic and labelled as such: template variable
// extraction reads identifiers out of output tags, it does not execute the
// template engine. Names the template itself defines — `each` loop vars,
// arrow-function params, `- var` / `<% var %>` declarations — are filtered
// out, as are client-side `script.` blocks, Pug comments, and browser
// globals; the rest is a best-effort read, and every check built on it only
// ever quiets when it cannot tell (spread locals, renders from middleware).
var fs = require("fs");
var path = require("path");

var SKIP_DIRS = ["node_modules", ".git", ".wavi", "dist", "build", ".next"];
var VIEW_EXTENSIONS = ["ejs", "pug"];

// JS keywords and template-engine globals: never locals.
var KEYWORDS = [
  "if", "else", "for", "while", "do", "switch", "case", "default", "break",
  "continue", "return", "function", "var", "let", "const", "new", "typeof",
  "instanceof", "in", "of", "try", "catch", "finally", "throw", "void",
  "delete", "this", "true", "false", "null", "undefined", "class", "extends",
  "super", "import", "export", "async", "await", "yield", "static", "get",
  "set", "each", "block", "mixin", "include", "unless", "when"
];
var GLOBALS = [
  "console", "JSON", "Math", "Date", "Object", "Array", "String", "Number",
  "Boolean", "RegExp", "Error", "Promise", "parseInt", "parseFloat", "isNaN",
  "isFinite", "encodeURIComponent", "decodeURIComponent", "encodeURI",
  "decodeURI", "require", "module", "exports", "process", "global", "Buffer",
  "setTimeout", "clearTimeout", "__dirname", "__filename",
  // Browser globals: they show up in Pug attribute/code lines and in inline
  // client script, never as server-passed locals.
  "document", "window", "navigator", "location", "history", "localStorage",
  "sessionStorage", "fetch", "alert", "confirm", "setInterval", "clearInterval",
  "requestAnimationFrame", "FormData", "URL", "URLSearchParams", "Headers",
  "Response", "Request", "AbortController", "TextDecoder", "TextEncoder",
  "IntersectionObserver", "MutationObserver", "CustomEvent", "Event", "Node",
  "Element", "HTMLElement", "Image", "XMLHttpRequest", "WebSocket", "Worker",
  "indexedDB", "crypto", "screen", "performance"
];

/** Identifiers used by an expression: roots of dotted chains, keywords/globals dropped. */
function identifiersOf(expr) {
  var out = [];
  var seen = {};
  function push(name) {
    if (KEYWORDS.indexOf(name) !== -1 || GLOBALS.indexOf(name) !== -1) return;
    if (!seen[name]) { seen[name] = true; out.push(name); }
  }
  function scan(s) {
    // Template-literal holes first: `${name}` contributes its identifiers —
    // the backtick string itself is stripped below, so without this step a
    // variable used only inside a hole would vanish.
    s = s.replace(/\$\{([^{}]*)\}/g, function (_, inner) { scan(inner); return ""; });
    s
      .replace(/\.[A-Za-z_$][A-Za-z0-9_$]*/g, "") // properties are not locals: todos.length -> todos
      .replace(/\/[^/\n]*\\[^/\n]*\/[a-z]*/g, "") // regex literals: /\s+/g holds no locals, only `s` and `g`
      .replace(/['"`][^'"`]*['"`]/g, "") // string literals hold no locals
      .replace(/[A-Za-z_$][A-Za-z0-9_$]*/g, function (name) { push(name); return ""; });
  }
  scan(String(expr || ""));
  return out;
}

/** Arrow-function params anywhere in a text: `(x) =>`, `(x, i) =>`, `x =>`. */
function arrowParamsOf(text) {
  var params = [];
  String(text || "").replace(/\(\s*([A-Za-z_$][A-Za-z0-9_$]*)(\s*,\s*[A-Za-z_$][A-Za-z0-9_$]*)*\s*\)\s*=>|([A-Za-z_$][A-Za-z0-9_$]*)\s*=>/g,
    function (_, first, rest, single) {
      if (first) {
        params.push(first);
        (rest || "").replace(/[A-Za-z_$][A-Za-z0-9_$]*/g, function (n) { params.push(n); return ""; });
      }
      if (single) params.push(single);
      return "";
    });
  return params;
}

function sortedUnique(list) {
  return list.filter(function (v, i, a) { return a.indexOf(v) === i; }).sort();
}

/** Keys of a `{ a: 1, b }` object-literal text, or null when it is not one. */
function objectKeys(text) {
  var trimmed = String(text || "").trim();
  if (trimmed.charAt(0) !== "{") return null;
  var keys = [];
  trimmed.replace(/([A-Za-z_$][A-Za-z0-9_$]*)\s*:/g, function (_, k) { keys.push(k); return ""; });
  return keys;
}

/** Parse an EJS template: output-tag locals, include() calls, no layout concept. */
function parseEjs(text) {
  var variables = [];
  var includes = [];
  var defined = []; // names the template itself defines: loop vars, var x = ...
  var stripped = String(text || "").replace(/<%#[\s\S]*?%>/g, "");
  // Arrow-function params are template-defined too: items.map(x => x.name)
  // uses `items` and defines `x`, even inside an output tag.
  arrowParamsOf(stripped).forEach(function (n) { defined.push(n); });
  // Code tags define names the template owns — forEach/map callback params,
  // for-loop vars, var/let/const declarations. Those are not locals, even
  // when the same name is used later in the file (over-approximate on
  // purpose: it only ever quiets the missing-locals check).
  stripped.replace(/<%(?![#=-])[\s\S]*?%>/g, function (tag) {
    var expr = tag.replace(/^<%/, "").replace(/%>$/, "");
    expr.replace(/\.(?:forEach|map|filter|find|some|every|reduce)\s*\(\s*(?:function\s*\(\s*([^)]*)|\(\s*([^)]*)\)\s*=>|([A-Za-z_$][A-Za-z0-9_$]*)\s*=>)/g,
      function (_, a, b, c) {
        (a || b || "").split(",").forEach(function (p) {
          var n = p.trim().split(/\s*=/)[0].trim();
          if (/^[A-Za-z_$][A-Za-z0-9_$]*$/.test(n)) defined.push(n);
        });
        if (c) defined.push(c);
        return "";
      });
    expr.replace(/\bfor\s*\(\s*(?:var|let|const)\s+([A-Za-z_$][A-Za-z0-9_$]*)/g, function (_, n) { defined.push(n); return ""; });
    expr.replace(/\b(?:var|let|const)\s+([A-Za-z_$][A-Za-z0-9_$]*)\s*=/g, function (_, n) { defined.push(n); return ""; });
    return "";
  });
  // include('partials/head', { title: title }) — the locals object passes
  // values, so its keys are not variables; strip `key:` before reading it.
  stripped.replace(/include\s*\(\s*['"]([^'"]+)['"]\s*(?:,\s*(\{[\s\S]*?\}))?\s*\)/g,
    function (_, name, localsText) {
      var locals = localsText ? objectKeys(localsText) : null;
      includes.push({ view: name, locals: locals });
      if (localsText) {
        var values = localsText.replace(/([A-Za-z_$][A-Za-z0-9_$]*)\s*:/g, "");
        identifiersOf(values).forEach(function (v) { variables.push(v); });
      }
      return "";
    });
  stripped.replace(/<%[-=][\s\S]*?%>/g, function (tag) {
    var expr = tag.replace(/^<%[-=]/, "").replace(/%>$/, "");
    if (/^\s*include\s*\(/.test(expr)) return "";
    identifiersOf(expr).forEach(function (v) { variables.push(v); });
    return "";
  });
  // Control-flow tags name locals too: <% if (user) { %>, <% todos.forEach...
  stripped.replace(/<%(?![#=-])[\s\S]*?%>/g, function (tag) {
    var expr = tag.replace(/^<%/, "").replace(/%>$/, "");
    if (/^\s*include\s*\(/.test(expr)) return "";
    identifiersOf(expr).forEach(function (v) { variables.push(v); });
    return "";
  });
  return {
    variables: sortedUnique(variables.filter(function (v) { return defined.indexOf(v) === -1; })),
    includes: includes,
    extends: null
  };
}

/** Parse a Pug template: extends/include lines, interpolations, code output, conditions. */
function parsePug(text) {
  var variables = [];
  var includes = [];
  var extendsName = null;
  var defined = []; // names the template itself defines: each loop vars, - var x
  var skipIndent = null; // inside a text block: client code, not template expressions
  // Arrow-function params are template-defined: .map(place => place.name)
  // uses the collection and defines `place`, even inside an interpolation.
  arrowParamsOf(text).forEach(function (n) { defined.push(n); });

  /** Content of the first balanced (...) group in a line, or null. */
  function balancedParens(line) {
    var start = line.indexOf("(");
    if (start === -1) return null;
    var depth = 0;
    for (var i = start; i < line.length; i++) {
      if (line[i] === "(") depth++;
      else if (line[i] === ")") {
        depth--;
        if (depth === 0) return line.slice(start + 1, i);
      }
    }
    return null;
  }

  /** Split on commas that are not inside parens or strings: `replace(/x/, '_')` is one attribute. */
  function splitTopLevel(text) {
    var parts = [];
    var current = "";
    var depth = 0;
    var quote = null;
    for (var i = 0; i < text.length; i++) {
      var ch = text[i];
      if (quote) {
        current += ch;
        if (ch === quote && text[i - 1] !== "\\") quote = null;
      } else if (ch === "'" || ch === '"' || ch === "`") {
        quote = ch;
        current += ch;
      } else if (ch === "(") {
        depth++;
        current += ch;
      } else if (ch === ")") {
        depth--;
        current += ch;
      } else if (ch === "," && depth === 0) {
        parts.push(current);
        current = "";
      } else {
        current += ch;
      }
    }
    parts.push(current);
    return parts;
  }

  String(text || "").split("\n").forEach(function (line) {
    var indent = line.match(/^\s*/)[0].length;
    if (skipIndent !== null) {
      // Blank lines do not end the block — only a real line at or above the
      // block's indent does. (Script blocks are full of blank lines.)
      if (line.trim() === "") return;
      if (indent > skipIndent) return;
      skipIndent = null;
    }
    var trimmed = line.trim();
    var m;
    // Pug comments (`// ...` / `//- ...`) are prose, not template code —
    // a comment like `//- ... so they only execute after the user` holds
    // no locals, but its `=`-less words still read as identifiers.
    if (/^\/\/-?/.test(trimmed)) return;
    // Any tag ending in `.` is a raw-text block, not just script/style:
    // `pre.small.` holds a code sample, `script(type='...').` holds the
    // Facebook Pixel loader. A bare `script` / `style` tag is one too — Pug
    // treats their indented content as text even without the dot. A `:filter`
    // line opens one as well.
    if (/^[a-zA-Z][\w-]*((?:[.#][\w-]+)*)(\([^)]*\))?\.$/.test(trimmed) ||
        /^(script|style)(\([^)]*\))?((?:[.#][\w-]+)*)\.?$/.test(trimmed) ||
        /^:[a-zA-Z]/.test(trimmed)) {
      skipIndent = indent;
      return;
    }
    if ((m = /^extends\s+['"]?([^'"\s]+)['"]?/.exec(trimmed))) { extendsName = m[1]; return; }
    if ((m = /^include\s+['"]?([^'"\s(]+)['"]?/.exec(trimmed))) { includes.push({ view: m[1], locals: null }); return; }
    // Interpolations anywhere on the line: #{title}, !{html}. One level of
    // nesting, so a hole inside a template literal — `#{`Hi ${name}`}` —
    // does not truncate the match at the hole's `}`.
    (trimmed.match(/#\{((?:[^}{}]|\{[^}]*\})*)\}|!{((?:[^}{}]|\{[^}]*\})*)\}/g) || []).forEach(function (interp) {
      identifiersOf(interp.slice(2, -1)).forEach(function (v) { variables.push(v); });
    });
    // Unbuffered code: `- var x = ...` defines x; the rest may still use locals.
    if ((m = /^-\s*(.*)$/.exec(trimmed))) {
      var code = m[1];
      var decl = /^(var|let|const)\s+([A-Za-z_$][A-Za-z0-9_$]*)\s*=/.exec(code);
      if (decl) {
        defined.push(decl[2]);
        code = code.replace(/^(var|let|const)\s+[A-Za-z_$][A-Za-z0-9_$]*\s*=/, "");
      }
      identifiersOf(code).forEach(function (v) { variables.push(v); });
      return;
    }
    // Loop / condition heads: `each todo in todos`, `if user`, `while n < total`.
    // These run before the code-output check: `if user == admin` holds an
    // `=` that is not code output. The `each` vars are template-defined, not
    // locals — `each gif in gifs` uses `gifs` and defines `gif`.
    if ((m = /^each\s+([A-Za-z_$][A-Za-z0-9_$]*)(?:\s*,\s*([A-Za-z_$][A-Za-z0-9_$]*))?\s+in\s+(.+)/.exec(trimmed))) {
      defined.push(m[1]);
      if (m[2]) defined.push(m[2]);
      identifiersOf(m[3]).forEach(function (v) { variables.push(v); });
      return;
    }
    if ((m = /^(?:if\s+(.+)|else\s+if\s+(.+)|unless\s+(.+)|while\s+(.+))/.exec(trimmed))) {
      var cond = m[1] || m[2] || m[3] || m[4] || "";
      identifiersOf(cond).forEach(function (v) { variables.push(v); });
      return;
    }
    // Attribute values: `meta(content=siteURL)`, `a(href=url)` — the value
    // after `=` is an expression; quoted values hold no locals. The parens
    // are matched balanced, so `src=user.gravatar()` does not truncate the
    // attribute list and leak the later `height='96'` as code.
    var paren = balancedParens(trimmed);
    if (paren !== null) {
      splitTopLevel(paren).forEach(function (attr) {
        var eq = attr.indexOf("=");
        if (eq === -1) return;
        var value = attr.slice(eq + 1).trim();
        if (!value || value.charAt(0) === "'" || value.charAt(0) === '"') return;
        identifiersOf(value).forEach(function (v) { variables.push(v); });
      });
    }
    // Code output: `h1= title`, `p= user.name`, `.small= provider`, or a
    // bare `= expr`. The `=` must come after the tag name and its balanced
    // attribute parens — an `=` inside the parens (or in a quoted value) is
    // not code output, so the tag and parens are stripped first and only a
    // leading `=` counts.
    var rest = trimmed.replace(/^(?:[a-zA-Z][\w-]*)?(?:[.#][\w-]+)*/, "");
    if (rest.charAt(0) === "(") {
      var attrs = balancedParens(rest);
      rest = attrs === null ? "" : rest.slice(rest.indexOf("(") + attrs.length + 2);
    }
    if ((m = /^=(!)?\s*(.+)$/.exec(rest))) {
      identifiersOf(m[2]).forEach(function (v) { variables.push(v); });
      return;
    }
  });
  // Loop vars and `- var` names are template-defined, not locals. Filtered
  // at the end, over-approximate on purpose: a loop var that shares a name
  // with a real local only ever quiets the missing-locals check.
  return {
    variables: sortedUnique(variables.filter(function (v) { return defined.indexOf(v) === -1; })),
    includes: includes,
    extends: extendsName
  };
}

/** Parse one template file's text. Engine is the file extension ("ejs" / "pug"). */
function parseView(text, engine) {
  if (engine === "pug") return parsePug(text);
  return parseEjs(text);
}

function walkFiles(rootFolder, onFile, onDir) {
  function walk(dir) {
    var entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch (e) {
      return;
    }
    entries.forEach(function (entry) {
      if (SKIP_DIRS.indexOf(entry.name) !== -1) return;
      var full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (onDir) onDir(full);
        walk(full);
      } else if (entry.isFile() && onFile) {
        onFile(full);
      }
    });
  }
  walk(rootFolder);
}

function toRel(rootFolder, full) {
  return path.relative(rootFolder, full).replace(/\\/g, "/");
}

/** Every .ejs / .pug template in the repo: [{ file (repo-relative), engine }]. */
function findViews(rootFolder) {
  var views = [];
  walkFiles(rootFolder, function (full) {
    var ext = path.extname(full).slice(1);
    if (VIEW_EXTENSIONS.indexOf(ext) !== -1) {
      views.push({ file: toRel(rootFolder, full), engine: ext });
    }
  });
  return views.sort(function (a, b) { return a.file < b.file ? -1 : 1; });
}

/** Directories literally named "views", repo-relative — the Express convention. */
function findViewsDirs(rootFolder) {
  var dirs = [];
  walkFiles(rootFolder, null, function (full) {
    if (path.basename(full) === "views") dirs.push(toRel(rootFolder, full));
  });
  return dirs;
}

/**
 * Resolve a `res.render('account/login')` view name to a repo-relative template
 * file, or null. Tries the name as given (with or without extension), under
 * each views dir and relative to the including template's own directory.
 */
function resolveViewName(name, rootFolder, baseDir) {
  if (!name || typeof name !== "string") return null;
  var clean = name.replace(/^\/+/, "");
  var hasExt = /\.(ejs|pug)$/.test(clean);
  var bases = [];
  if (baseDir) bases.push(baseDir);
  findViewsDirs(rootFolder).forEach(function (d) { if (bases.indexOf(d) === -1) bases.push(d); });
  bases.push("");
  var candidates = [];
  bases.forEach(function (base) {
    var joined = base ? base + "/" + clean : clean;
    if (hasExt) {
      candidates.push(joined);
    } else {
      candidates.push(joined + ".ejs", joined + ".pug", joined + "/index.ejs", joined + "/index.pug");
    }
  });
  for (var i = 0; i < candidates.length; i++) {
    if (fs.existsSync(path.join(rootFolder, candidates[i]))) {
      return path.normalize(candidates[i]).replace(/\\/g, "/");
    }
  }
  return null;
}

/** JS text with comments removed, for the textual scans below. `//` only
 * counts as a comment when it is not part of `://` — a URL in a string is
 * not a comment, but `// response.render('index', ...)` in app.js is. */
function stripComments(text) {
  // Block comments collapse to their newlines, so line numbers survive.
  var noBlocks = String(text || "").replace(/\/\*[\s\S]*?\*\//g, function (m) {
    return m.replace(/[^\n]/g, "");
  });
  return noBlocks.split("\n").map(function (line) {
    var idx = line.search(/(^|[\s;{}()])\/\//);
    if (idx === -1) return line;
    // The match starts at the char before `//` (or at 0); cut from the `//`.
    var cut = line.indexOf("//", idx === 0 ? 0 : idx + 1);
    return cut === -1 ? line : line.slice(0, cut);
  }).join("\n");
}

/**
 * Locals every template receives without a render call: `res.locals.x` /
 * `app.locals.x` assignments in the app's JS, plus `_csrf` when a lusca /
 * csurf CSRF middleware is in use (it sets `res.locals._csrf` itself).
 * A textual scan, not an AST pass — assignments in dead code still count,
 * which only ever makes the missing-locals check quieter, never louder.
 */
function findMiddlewareLocals(rootFolder) {
  var found = {};
  var csrf = false;
  walkFiles(rootFolder, function (full) {
    if (!/\.(js|ts|tsx|jsx)$/.test(full)) return;
    var text;
    try {
      text = stripComments(fs.readFileSync(full, "utf8"));
    } catch (e) {
      return;
    }
    text.replace(/(?:res|response|reply)\.locals\.([A-Za-z_$][A-Za-z0-9_$]*)\s*=/g, function (_, name) {
      found[name] = true;
      return "";
    });
    text.replace(/app\.locals\.([A-Za-z_$][A-Za-z0-9_$]*)\s*=/g, function (_, name) {
      found[name] = true;
      return "";
    });
    if (/lusca\s*\.\s*csrf\s*\(|csurf\s*\(|lusca\s*\(\s*\{[^}]*csrf\s*:/.test(text)) csrf = true;
  });
  if (csrf) found._csrf = true;
  return Object.keys(found).sort();
}

/**
 * `.render('name', ...)` calls anywhere in the app's JS — including the
 * catch-all `app.use((req, res) => res.status(404).render('404', ...))`
 * that is not a route and the flow walker never sees. Only used to mark a
 * template as rendered at all; the locals stay unknown, so a view rendered
 * only this way never raises a missing-locals flag.
 */
function findLooseRenders(rootFolder) {
  var renders = [];
  walkFiles(rootFolder, function (full) {
    if (!/\.(js|ts|tsx|jsx)$/.test(full)) return;
    var text;
    try {
      text = stripComments(fs.readFileSync(full, "utf8"));
    } catch (e) {
      return;
    }
    var re = /\.render\s*\(\s*['"]([^'"]+)['"]/g;
    var m;
    while ((m = re.exec(text)) !== null) {
      var line = text.slice(0, m.index).split("\n").length;
      renders.push({ view: m[1], file: toRel(rootFolder, full), line: line });
    }
  });
  return renders;
}
function buildViews(input) {
  var rootFolder = input.rootFolder;
  var flows = input.flows || [];
  var middlewareLocals = input.middlewareLocals || [];

  var views = findViews(rootFolder).map(function (v) {
    var parsed = parseView(fs.readFileSync(path.join(rootFolder, v.file), "utf8"), v.engine);
    return {
      file: v.file,
      engine: v.engine,
      variables: parsed.variables,
      includes: parsed.includes,
      extends: parsed.extends,
      renderedBy: [],
      looseRenders: [],
      missingLocals: [],
      used: false
    };
  });
  var byFile = {};
  views.forEach(function (v) { byFile[v.file] = v; });

  // Resolve includes / extends to files (relative to the template's own dir
  // first — EJS/Pug includes are file-relative — then the views dirs).
  views.forEach(function (v) {
    var dir = path.dirname(v.file);
    v.includes.forEach(function (inc) {
      inc.file = resolveViewName(inc.view, rootFolder, dir === "." ? null : dir);
    });
    if (v.extends) {
      v.extends = { view: v.extends, file: resolveViewName(v.extends, rootFolder, dir === "." ? null : dir) };
    }
  });

  // Which routes render each template, and with which locals.
  function collectRenderSteps(steps, out) {
    (steps || []).forEach(function (s) {
      if (s.kind === "response" && s.viewFile) out.push(s);
      if (s.children) collectRenderSteps(s.children, out);
    });
  }
  flows.forEach(function (flow) {
    var steps = [];
    collectRenderSteps(flow.steps, steps);
    (flow.middleware || []).forEach(function (mw) { collectRenderSteps(mw.steps, steps); });
    steps.forEach(function (s) {
      var view = byFile[s.viewFile];
      if (!view) return;
      view.renderedBy.push({
        route: flow.method + " " + flow.fullPath,
        file: s.file,
        line: s.line,
        locals: s.locals || null
      });
    });
  });

  // Locals a view receives: from the routes that render it directly, plus
  // the locals each includer passes in its include() call, plus the
  // middleware locals every template gets. A partial that only ever
  // receives its data through include() is not missing anything.
  // Renders the flow walker never sees (catch-all middleware) mark the
  // template used with unknown locals — unless the same call is already a
  // flow step, in which case the walker said it first.
  var renderedStepAt = {};
  views.forEach(function (v) {
    v.renderedBy.forEach(function (r) { renderedStepAt[r.file + ":" + r.line] = true; });
  });
  findLooseRenders(rootFolder).forEach(function (r) {
    var file = resolveViewName(r.view, rootFolder);
    var view = file && byFile[file];
    if (!view) return;
    if (renderedStepAt[r.file + ":" + r.line]) return;
    view.looseRenders.push({ file: r.file, line: r.line, view: r.view });
  });
  var passedLocals = {};
  views.forEach(function (v) {
    var passed = {};
    middlewareLocals.forEach(function (l) { passed[l] = true; });
    var unknown = v.looseRenders.length > 0;
    v.renderedBy.forEach(function (r) {
      if (r.locals === null) { unknown = true; return; }
      r.locals.forEach(function (l) { passed[l] = true; });
    });
    passedLocals[v.file] = { passed: passed, unknown: unknown };
  });
  views.forEach(function (v) {
    v.includes.forEach(function (inc) {
      var target = inc.file && byFile[inc.file];
      if (!target || !inc.locals) return;
      inc.locals.forEach(function (l) { passedLocals[target.file].passed[l] = true; });
    });
  });
  // A layout receives the locals of every view that extends it — in Pug the
  // child and the layout share one render call. Propagate to a fixpoint so
  // chained layouts (child → layout → base) inherit down the chain.
  var propagated = true;
  while (propagated) {
    propagated = false;
    views.forEach(function (v) {
      if (!v.extends || !v.extends.file) return;
      var target = byFile[v.extends.file];
      if (!target) return;
      if (passedLocals[v.file].unknown && !passedLocals[target.file].unknown) {
        passedLocals[target.file].unknown = true;
        propagated = true;
      }
      Object.keys(passedLocals[v.file].passed).forEach(function (l) {
        if (!passedLocals[target.file].passed[l]) {
          passedLocals[target.file].passed[l] = true;
          propagated = true;
        }
      });
    });
  }
  views.forEach(function (v) {
    var info = passedLocals[v.file];
    v.missingLocals = (v.renderedBy.length || v.includes.length) && !info.unknown
      ? v.variables.filter(function (name) { return !info.passed[name]; })
      : [];
  });

  // A partial included by a used view is used even though no route renders
  // it directly; layouts reached through `extends` count the same way.
  // Reachability runs outward from the rendered roots.
  views.forEach(function (v) { v.used = v.renderedBy.length > 0 || v.looseRenders.length > 0; });
  var queue = views.filter(function (v) { return v.used; });
  while (queue.length) {
    var current = queue.pop();
    current.includes.forEach(function (inc) {
      var target = inc.file && byFile[inc.file];
      if (target && !target.used) { target.used = true; queue.push(target); }
    });
    if (current.extends && current.extends.file) {
      var parent = byFile[current.extends.file];
      if (parent && !parent.used) { parent.used = true; queue.push(parent); }
    }
  }

  return views;
}

module.exports = {
  VIEW_EXTENSIONS: VIEW_EXTENSIONS,
  findViews: findViews,
  findViewsDirs: findViewsDirs,
  findMiddlewareLocals: findMiddlewareLocals,
  findLooseRenders: findLooseRenders,
  resolveViewName: resolveViewName,
  parseView: parseView,
  identifiersOf: identifiersOf,
  buildViews: buildViews
};
