"use strict";
var _ = require("underscore")._;
var pathAndFile = require("./pathAndFile");
var timer = require("./timer");
var scan = require("./scan");
var parsersHelper = require("./parsersHelper");

/** Re-export path/file and timer; add getCount, scan wrappers, escapeHTML for backward compatibility. */
var utils = {
  counter: {},
  getCount: function (counterName) {
    if (_.isUndefined(parsersHelper.counter[counterName])) {
      parsersHelper.counter[counterName] = 1;
    } else {
      parsersHelper.counter[counterName]++;
    }
    return counterName + ">" + parsersHelper.counter[counterName];
  },
  startTimer: timer.startTimer,
  stopTimer: timer.stopTimer,
  read: pathAndFile.read,
  writefile: pathAndFile.writefile,
  read_node: pathAndFile.read_node,
  correctPathSync: pathAndFile.correctPathSync,
  normalizePathForMatch: pathAndFile.normalizePathForMatch,
  normalize: pathAndFile.normalize,
  append: pathAndFile.append,
  scanFiles: function (websiteFolder, filter) {
    return new Promise(function (resolve, reject) {
      scan(websiteFolder, filter, false, function (err, fileList) {
        if (err) reject(err);
        else resolve(fileList);
      });
    });
  },
  scanFilesWithTree: function (websiteFolder, options) {
    return scan.scanFilesWithTree(websiteFolder, options || { extensions: ["js", "html", "css"], excludeDirs: ["node_modules"], includeNodeModules: false });
  },
  progress: timer.progress,
  escapeHTML: function (text) {
    var chr = { '"': "", "&": "", "<": "", ">": "", "@": "" };
    function escapeChar(a) {
      return chr[a];
    }
    return text.replace(/[\"&<>]/g, escapeChar);
  }
};

module.exports = utils;
