"use strict";
// Leaf module: no outgoing imports; builds import-relation adder for the JS parser.
var _ = require("underscore")._;

var JS_TS_EXTENSIONS = [".ts", ".tsx", ".js", ".jsx"];

/**
 * Candidate file paths for a resolved base path: the path itself, then each JS/TS
 * extension, then an index file in the directory (TypeScript resolves `@/components`
 * to `components/index.ts`, and `./utils` to `utils/index.js`).
 */
function candidatePaths(baseResolved) {
  var candidates = [baseResolved];
  JS_TS_EXTENSIONS.forEach(function (ext) {
    candidates.push(baseResolved + ext);
    candidates.push(baseResolved + "/index" + ext);
  });
  return candidates;
}

/**
 * Build a resolver from an import/require source to the identified file id.
 * Tries multiple extensions (.ts, .tsx, .js, .jsx) so TS/TSX imports resolve.
 * @param {Array<{ name: string, id: number }>} identifiedFiles - From db.getIdentifiedFiles()
 * @param {string} pathStr - Current file path
 * @param {Object} utils - normalizePathForMatch, correctPathSync
 * @param {function(string): (string[]|null)} [aliasResolver] - tsconfig `paths` resolver
 *   (src/lib/tsconfigPaths); maps an aliased specifier to candidate absolute paths, or null
 * @returns {function(string): (number|null)}
 */
function createImportResolver(identifiedFiles, pathStr, utils, aliasResolver) {
  var nameSet = {};
  identifiedFiles.forEach(function (f) {
    if (f.name) nameSet[f.name] = f;
  });

  function lookup(baseResolved) {
    var candidates = candidatePaths(baseResolved);
    for (var i = 0; i < candidates.length; i++) {
      if (nameSet[candidates[i]]) return nameSet[candidates[i]].id;
    }
    return null;
  }

  return function resolveImport(rawSource) {
    if (!rawSource || typeof rawSource !== "string") return null;
    // Aliased specifiers (`@/components/header`, `~lib/util`) are not relative paths:
    // try the tsconfig `paths` mapping first, before the relative-path logic turns
    // them into a nonsense path under the importing file's folder.
    if (aliasResolver && rawSource.charAt(0) !== "." && rawSource.charAt(0) !== "/") {
      var candidates = aliasResolver(rawSource);
      if (candidates) {
        for (var c = 0; c < candidates.length; c++) {
          var aliasId = lookup(utils.normalizePathForMatch(candidates[c]));
          if (aliasId !== null) return aliasId;
        }
      }
    }
    var baseResolved = utils.normalizePathForMatch(
      utils.correctPathSync(rawSource, pathStr, ""),
      pathStr
    );
    return lookup(baseResolved);
  };
}

/**
 * Build an addImportRelation function for a given file context.
 * @param {Array<{ name: string, id: number }>} identifiedFiles - From db.getIdentifiedFiles()
 * @param {string} pathStr - Current file path
 * @param {number} fileClassId - Current file's class id
 * @param {Object} db - Model (addRelations)
 * @param {Object} utils - normalizePathForMatch, correctPathSync
 * @param {function(string): (string[]|null)} [aliasResolver] - tsconfig `paths` resolver
 * @returns {function(string): void}
 */
function createImportAdder(identifiedFiles, pathStr, fileClassId, db, utils, aliasResolver) {
  var resolveImport = createImportResolver(identifiedFiles, pathStr, utils, aliasResolver);

  return function addImportRelation(rawSource) {
    var targetId = resolveImport(rawSource);
    if (targetId !== null && targetId !== fileClassId) {
      db.addRelations({
        from: fileClassId,
        to: targetId,
        relationship: "jsImport",
        cluster: true
      });
    }
  };
}

module.exports = { createImportAdder: createImportAdder, createImportResolver: createImportResolver };
