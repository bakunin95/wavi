"use strict";
var _ = require("underscore")._;
var pathAndFileApi = require("./pathAndFileApi");
var timerApi = require("./timerApi");
var scanApi = require("./scanApi");
var parsersHelper = require("./parsersHelper");

/** Thin aggregator: re-exports from domain-specific utils (pathAndFileApi, timerApi, scanApi) for backward compatibility. */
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
  startTimer: timerApi.startTimer,
  stopTimer: timerApi.stopTimer,
  read: pathAndFileApi.read,
  writefile: pathAndFileApi.writefile,
  read_node: pathAndFileApi.read_node,
  correctPathSync: pathAndFileApi.correctPathSync,
  normalizePathForMatch: pathAndFileApi.normalizePathForMatch,
  normalize: pathAndFileApi.normalize,
  append: pathAndFileApi.append,
  scanFiles: scanApi.scanFiles,
  scanFilesWithTree: scanApi.scanFilesWithTree,
  progress: timerApi.progress,
  escapeHTML: function (text) {
    var chr = { '"': "", "&": "", "<": "", ">": "", "@": "" };
    function escapeChar(a) {
      return chr[a];
    }
    return text.replace(/[\"&<>]/g, escapeChar);
  }
};

module.exports = utils;
