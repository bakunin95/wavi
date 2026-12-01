"use strict";
var _ = require("underscore")._;
var utils = require("../utils/utils");

/**
 * Identify files: assign type/fill from extension, add each as a class to the model, return list.
 * @param {string[]} fileList - Full paths
 * @param {{ extensions?: string[] }} cfg - Config (extensions used for default)
 * @param {Object} extensionTypeMap - Map of ext -> { type, fill }
 * @param {Object} model - In-memory model (addClass, getClasses, etc.)
 * @returns {Promise<Array<{ name: string, id: number, cluster: string }>>}
 */
function identifyFiles(fileList, cfg, extensionTypeMap, model) {
  var extensions = (cfg && cfg.extensions) ? cfg.extensions : ["js", "html", "css"];
  return new Promise(function (resolve) {
    var newList = [];
    var ids = 0;
    _.each(fileList, function (item) {
      var ext = item.indexOf(".") > -1 ? item.split(".").pop().toLowerCase() : "";
      var info = extensionTypeMap[ext] || { type: ext || "js", fill: "lightyellow" };
      var type = info.type;
      var color = info.fill;
      var normalizedName = utils.normalizePathForMatch(item);
      var id = model.addClass({ name: normalizedName, displayName: item, fill: color, type: type, cluster: "cluster_" + ids, is_global: true });
      newList.push({ name: normalizedName, id: id, cluster: "cluster_" + ids });
      ids += 1;
    });
    resolve(newList);
  });
}

module.exports = { identifyFiles: identifyFiles };
