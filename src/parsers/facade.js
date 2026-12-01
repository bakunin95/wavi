"use strict";
var registry = require("./registry");
var parserRunner = require("../lib/parserRunner");

/**
 * Facade for the parser subsystem: single entry point for getting parsers and running them.
 * Clients depend only on this module instead of registry, css, html, javascript, etc.
 */
function getParsers(cfg) {
  return registry.getParsers(cfg || {});
}

function runParsers(parsers, allFiles, toParseSet, showProgress, model) {
  return parserRunner.runParsers(parsers, allFiles, toParseSet, showProgress, model);
}

module.exports = {
  getParsers: getParsers,
  runParsers: runParsers
};
