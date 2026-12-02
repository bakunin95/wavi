"use strict";
// Entry point for `wavi map`: load the file graph the analysis wrote, build the
// typed system map from it, and render the map outputs.
var fs = require("fs");
var systemGraph = require("./systemGraph");
var mapWriter = require("./mapWriter");

/**
 * @param {string} rootFolder - Repo that was analysed
 * @param {string} graphPath - Path to the wavi-graph.json the analysis wrote
 * @returns the system map object
 */
function buildMap(rootFolder, graphPath) {
  var graph = JSON.parse(fs.readFileSync(graphPath, "utf8"));
  return systemGraph.buildSystemMap({ rootFolder: rootFolder, graph: graph });
}

function writeMap(outDir, map) {
  return mapWriter.writeMap(outDir, map);
}

module.exports = { buildMap: buildMap, writeMap: writeMap };
