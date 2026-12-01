"use strict";
// Leaf module: no outgoing imports; builds import-relation adder for the JS parser.
var _ = require("underscore")._;

var JS_TS_EXTENSIONS = [".ts", ".tsx", ".js", ".jsx"];

/**
 * Build a resolver from an import/require source to the identified file id.
 * Tries multiple extensions (.ts, .tsx, .js, .jsx) so TS/TSX imports resolve.
 * @param {Array<{ name: string, id: number }>} identifiedFiles - From db.getIdentifiedFiles()
 * @param {string} pathStr - Current file path
 * @param {Object} utils - normalizePathForMatch, correctPathSync
 * @returns {function(string): (number|null)}
 */
function createImportResolver(identifiedFiles, pathStr, utils) {
  var nameSet = {};
  identifiedFiles.forEach(function (f) {
    if (f.name) nameSet[f.name] = f;
  });

  return function resolveImport(rawSource) {
    if (!rawSource || typeof rawSource !== "string") return null;
    var baseResolved = utils.normalizePathForMatch(
      utils.correctPathSync(rawSource, pathStr, ""),
      pathStr
    );
    var candidate = null;
    if (nameSet[baseResolved]) {
      candidate = nameSet[baseResolved];
    } else {
      for (var i = 0; i < JS_TS_EXTENSIONS.length; i++) {
        var withExt = baseResolved + JS_TS_EXTENSIONS[i];
        if (nameSet[withExt]) {
          candidate = nameSet[withExt];
          break;
        }
      }
    }
    return candidate ? candidate.id : null;
  };
}

/**
 * Build an addImportRelation function for a given file context.
 * @param {Array<{ name: string, id: number }>} identifiedFiles - From db.getIdentifiedFiles()
 * @param {string} pathStr - Current file path
 * @param {number} fileClassId - Current file's class id
 * @param {Object} db - Model (addRelations)
 * @param {Object} utils - normalizePathForMatch, correctPathSync
 * @returns {function(string): void}
 */
function createImportAdder(identifiedFiles, pathStr, fileClassId, db, utils) {
  var resolveImport = createImportResolver(identifiedFiles, pathStr, utils);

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
