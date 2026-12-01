"use strict";
// Leaf module: no outgoing imports; builds import-relation adder for the JS parser.
var _ = require("underscore")._;

var JS_TS_EXTENSIONS = [".ts", ".tsx", ".js", ".jsx"];

/**
 * Build an addImportRelation function for a given file context.
 * Tries multiple extensions (.ts, .tsx, .js, .jsx) so TS/TSX imports resolve and create jsImport edges.
 * @param {Array<{ name: string, id: number }>} identifiedFiles - From db.getIdentifiedFiles()
 * @param {string} pathStr - Current file path
 * @param {number} fileClassId - Current file's class id
 * @param {Object} db - Model (addRelations)
 * @param {Object} utils - normalizePathForMatch, correctPathSync
 * @returns {function(string): void}
 */
function createImportAdder(identifiedFiles, pathStr, fileClassId, db, utils) {
  var nameSet = {};
  identifiedFiles.forEach(function (f) {
    if (f.name) nameSet[f.name] = f;
  });

  return function addImportRelation(rawSource) {
    if (!rawSource || typeof rawSource !== "string") return;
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
    if (candidate && candidate.id !== fileClassId) {
      db.addRelations({
        from: fileClassId,
        to: candidate.id,
        relationship: "jsImport",
        cluster: true
      });
    }
  };
}

module.exports = { createImportAdder: createImportAdder };
