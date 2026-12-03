"use strict";
// tsconfig / jsconfig `paths` alias resolution. A project that imports `@/components/header`
// instead of `../../components/header` used to lose the edge entirely: the import resolver
// only understood relative paths, so every aliased import vanished from the graph.
// This module reads the project's tsconfig.json (or jsconfig.json) once per run and turns
// an aliased specifier into an absolute path the resolver can match against identified files.
var fs = require("fs");
var path = require("path");
var crypto = require("crypto");

/** Strip line and block comments outside string literals; tsconfig is JSONC, not JSON. */
function stripJsonComments(text) {
  var out = "";
  var i = 0;
  var inString = false;
  while (i < text.length) {
    var c = text[i];
    var next = text[i + 1];
    if (inString) {
      out += c;
      if (c === "\\" && next !== undefined) { out += next; i += 2; continue; }
      if (c === '"') inString = false;
      i++;
      continue;
    }
    if (c === '"') { inString = true; out += c; i++; continue; }
    if (c === "/" && next === "/") { while (i < text.length && text[i] !== "\n") i++; continue; }
    if (c === "/" && next === "*") {
      i += 2;
      while (i < text.length && !(text[i] === "*" && text[i + 1] === "/")) i++;
      i += 2;
      continue;
    }
    out += c;
    i++;
  }
  return out;
}

/** Parse JSONC: comments stripped, trailing commas removed. Returns null on invalid input. */
function parseJsonc(text) {
  try {
    var cleaned = stripJsonComments(text).replace(/,\s*([}\]])/g, "$1");
    return JSON.parse(cleaned);
  } catch (e) {
    return null;
  }
}

/**
 * Read one tsconfig/jsconfig file and merge its `extends` chain (child wins, base fills gaps).
 * @param {string} configPath - Absolute path to the config file
 * @param {number} depth - Recursion guard for circular extends
 * @returns {{ compilerOptions: Object, raw: string } | null}
 */
function readConfigChain(configPath, depth) {
  if (depth > 5) return null;
  var raw;
  try {
    raw = fs.readFileSync(configPath, "utf8");
  } catch (e) {
    return null;
  }
  var data = parseJsonc(raw);
  if (!data || typeof data !== "object") return null;
  var merged = { compilerOptions: {}, raw: raw };
  if (typeof data.extends === "string") {
    var basePath = path.resolve(path.dirname(configPath), data.extends);
    if (!/\.json$/i.test(basePath)) basePath += ".json";
    var base = readConfigChain(basePath, depth + 1);
    if (base) {
      merged.compilerOptions = Object.assign({}, base.compilerOptions);
      merged.raw = base.raw + "\n" + raw;
    }
  }
  var own = data.compilerOptions && typeof data.compilerOptions === "object" ? data.compilerOptions : {};
  // `paths` is replaced wholesale by the child (TypeScript semantics); baseUrl the same.
  Object.keys(own).forEach(function (key) {
    merged.compilerOptions[key] = own[key];
  });
  return merged;
}

/**
 * Load the alias config for a project root: tsconfig.json first, jsconfig.json as fallback.
 * @param {string} rootFolder - Absolute project root
 * @returns {{ baseUrl: string, paths: Object, hash: string } | null} - null when no usable config
 */
function loadTsconfigPaths(rootFolder) {
  var candidates = ["tsconfig.json", "jsconfig.json"];
  for (var i = 0; i < candidates.length; i++) {
    var configPath = path.join(rootFolder, candidates[i]);
    var chain = readConfigChain(configPath, 0);
    if (!chain) continue;
    var opts = chain.compilerOptions || {};
    var paths = opts.paths && typeof opts.paths === "object" && !Array.isArray(opts.paths) ? opts.paths : null;
    var baseUrl = typeof opts.baseUrl === "string" && opts.baseUrl !== ""
      ? path.resolve(path.dirname(configPath), opts.baseUrl)
      : path.dirname(configPath);
    // Without `paths` the only alias source is baseUrl itself; keep the config so bare
    // specifiers still resolve against it. Without either, there is nothing to resolve.
    if (!paths && !opts.baseUrl) return null;
    return {
      baseUrl: baseUrl.replace(/\\/g, "/"),
      hasBaseUrl: typeof opts.baseUrl === "string" && opts.baseUrl !== "",
      paths: paths || {},
      hash: crypto.createHash("sha256").update(chain.raw, "utf8").digest("hex")
    };
  }
  return null;
}

/**
 * Match a specifier against one `paths` pattern. Exact patterns match exactly;
 * `*` patterns match a prefix + suffix, capturing the middle. Returns the captured
 * text, or null when the pattern does not match.
 */
function matchPattern(pattern, specifier) {
  var star = pattern.indexOf("*");
  if (star === -1) return pattern === specifier ? "" : null;
  if (pattern.indexOf("*", star + 1) !== -1) return null; // TypeScript allows one `*`
  var prefix = pattern.slice(0, star);
  var suffix = pattern.slice(star + 1);
  if (specifier.indexOf(prefix) !== 0) return null;
  if (suffix && specifier.slice(-suffix.length) !== suffix) return null;
  if (specifier.length < prefix.length + suffix.length) return null;
  return specifier.slice(prefix.length, specifier.length - suffix.length);
}

/**
 * Build the alias resolver for a loaded config. Returns the candidate absolute paths
 * (forward slashes, no extension probing — the caller tries extensions and index files)
 * for a specifier, in order, or null when nothing applies. All targets of the matched
 * pattern are returned: the first target may point at a file that does not exist.
 * TypeScript tries the longest matching prefix first, then each target in order.
 */
function createAliasResolver(config) {
  var patterns = Object.keys(config.paths || {}).sort(function (a, b) {
    var pa = a.indexOf("*") === -1 ? a.length : a.indexOf("*");
    var pb = b.indexOf("*") === -1 ? b.length : b.indexOf("*");
    return pb - pa;
  });
  return function resolveAlias(specifier) {
    if (!specifier || typeof specifier !== "string") return null;
    if (specifier.charAt(0) === "." || specifier.charAt(0) === "/") return null;
    for (var i = 0; i < patterns.length; i++) {
      var captured = matchPattern(patterns[i], specifier);
      if (captured === null) continue;
      var targets = config.paths[patterns[i]];
      if (!Array.isArray(targets)) continue;
      var candidates = [];
      for (var j = 0; j < targets.length; j++) {
        if (typeof targets[j] !== "string") continue;
        candidates.push(path.resolve(config.baseUrl, targets[j].replace("*", captured)).replace(/\\/g, "/"));
      }
      if (candidates.length) return candidates;
    }
    // No `paths` pattern matched: a bare specifier may still live under an explicitly
    // declared baseUrl (the `baseUrl: "src"` project style). TypeScript resolves that
    // way too; a package name simply finds no file there and stays unresolved.
    if (config.hasBaseUrl) {
      return [path.resolve(config.baseUrl, specifier).replace(/\\/g, "/")];
    }
    return null;
  };
}

module.exports = {
  loadTsconfigPaths: loadTsconfigPaths,
  createAliasResolver: createAliasResolver,
  // Exported for tests.
  _matchPattern: matchPattern,
  _parseJsonc: parseJsonc
};
