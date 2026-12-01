"use strict";
// Leaf module: no outgoing imports; resolves script/link URLs and adds resource relations for the HTML parser.
var _ = require("underscore")._;

/**
 * Resolve script src / link href to an identified file and add a relation if found.
 * @param {string} rawPath - Value of src or href
 * @param {{ key: number, name: string }} parentFile - Current HTML file class
 * @param {string} [extension] - e.g. ".js" for scripts
 * @param {string} relationship - "htmlToJs" or "htmlToCss"
 * @param {Object} db - Model (getIdentifiedFiles, addRelations)
 * @param {Object} utils - normalizePathForMatch, correctPathSync
 */
function addResource(rawPath, parentFile, extension, relationship, db, utils) {
  if (!rawPath) return;
  // A <script src="app.jsx"> already names its extension. Appending ".js" would turn it into "app.jsx.js".
  var cleanPath = String(rawPath).split("?")[0].split("#")[0];
  var match = cleanPath.match(/\.[A-Za-z0-9]+$/);
  var effectiveExtension = match ? match[0] : extension;
  var correctedPath = utils.normalizePathForMatch(
    utils.correctPathSync(cleanPath, parentFile.name, effectiveExtension),
    parentFile.name
  );
  var candidate = _.findWhere(db.getIdentifiedFiles(), { name: correctedPath });
  if (candidate) {
    db.addRelations({
      from: parentFile.key,
      to: candidate.id,
      relationship: relationship,
      cluster: true
    });
  }
}

module.exports = { addResource: addResource };
