"use strict";
var _ = require("underscore")._;
var utils = require("../utils/utils");

/**
 * Build work items per parser and run all parser.parse(item). Returns a Promise when all done.
 * @param {Array<{ extensions: string[], parse: Function }>} parsers - From registry.getParsers
 * @param {string[]} allFiles - All file paths from scan
 * @param {Object} toParseSet - Set of normalized paths to parse (normalized path -> true)
 * @param {boolean} showProgress - Whether to call utils.progress
 * @param {Object} model - In-memory model (getClasses)
 * @returns {Promise<void>}
 */
function runParsers(parsers, allFiles, toParseSet, showProgress, model) {
  var allClasses = model.getClasses();
  var workByParser = [];
  parsers.forEach(function (parser) {
    var items = [];
    parser.extensions.forEach(function (ext) {
      if (ext === "js" || ext === "ts" || ext === "tsx" || ext === "jsx") {
        allFiles.forEach(function (filePath) {
          var fileExt = filePath.indexOf(".") > -1 ? filePath.split(".").pop().toLowerCase() : "";
          var normalizedPath = utils.normalizePathForMatch(filePath);
          if (fileExt === ext && toParseSet[normalizedPath]) {
            items.push(filePath);
          }
        });
      } else {
        var byType = _.where(allClasses, { type: ext });
        byType.forEach(function (cls) {
          if (toParseSet[cls.name]) items.push(cls);
        });
      }
    });
    if (items.length > 0) {
      workByParser.push({ parser: parser, items: items });
    }
  });

  var totalParse = 0;
  workByParser.forEach(function (p) { totalParse += p.items.length; });
  var doneCount = 0;

  // Narrow API handed to every parser as its second argument. Plugins use this instead of the whole model.
  var api = {
    addClass: function (cls) { return model.addClass(cls); },
    addRelation: function (rel) { model.addRelations(rel); },
    getClass: function (id) { return model.getClass(id); },
    getClasses: function () { return model.getClasses(); }
  };

  function wrapProgress(parserOp) {
    return function (item) {
      return Promise.resolve(parserOp(item, api)).then(function (r) {
        doneCount++;
        if (showProgress) utils.progress(doneCount, totalParse, "Parsing");
        return r;
      });
    };
  }

  if (showProgress && totalParse > 0) utils.progress(0, totalParse, "Parsing");

  var allPromises = [];
  workByParser.forEach(function (entry) {
    entry.items.forEach(function (item) {
      allPromises.push(wrapProgress(entry.parser.parse)(item));
    });
  });
  return Promise.all(allPromises).then(function () {
    if (showProgress && totalParse > 0) console.log("");
  });
}

module.exports = { runParsers: runParsers };
