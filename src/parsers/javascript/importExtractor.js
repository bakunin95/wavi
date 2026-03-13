"use strict";
var _ = require("underscore")._;

/**
 * Build an addImportRelation function for a given file context.
 * @param {Array<{ name: string, id: number }>} identifiedFiles - From db.getIdentifiedFiles()
 * @param {string} pathStr - Current file path
 * @param {number} fileClassId - Current file's class id
 * @param {Object} db - Model (addRelations)
 * @param {Object} utils - normalizePathForMatch, correctPathSync
 * @returns {function(string): void}
 */
function createImportRelationAdder(identifiedFiles, pathStr, fileClassId, db, utils) {
  return function addImportRelation(rawSource) {
    if (!rawSource || typeof rawSource !== "string") return;
    var correctedPath = utils.normalizePathForMatch(
      utils.correctPathSync(rawSource, pathStr, ".js"),
      pathStr
    );
    var candidate = _.findWhere(identifiedFiles, { name: correctedPath });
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

module.exports = { createImportRelationAdder: createImportRelationAdder };
