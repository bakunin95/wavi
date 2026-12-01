"use strict";
var path = require("path");
var parserStrategy = require("./parserStrategy");

var htmlParser = require("./html");
var cssParser = require("./css");
var javascriptParser = require("./javascript");

/** Built-in parsers: each implements the ParserStrategy interface (name, extensions, parse). */
var builtinParsers = [
  parserStrategy.createParserStrategy({
    name: "html",
    extensions: ["html"],
    parse: function (fileClass) {
      return htmlParser.parse(fileClass);
    }
  }),
  parserStrategy.createParserStrategy({
    name: "css",
    extensions: ["css"],
    parse: function (fileClass) {
      return cssParser.parse(fileClass);
    }
  }),
  parserStrategy.createParserStrategy({
    name: "javascript",
    extensions: ["js", "ts", "tsx", "jsx"],
    parse: function (filePath) {
      return javascriptParser.parse(filePath);
    }
  })
];

function loadPlugins(cfg) {
  var plugins = [];
  if (!cfg || !cfg.plugins || !Array.isArray(cfg.plugins)) return plugins;
  cfg.plugins.forEach(function (mod) {
    try {
      var plugin = require(mod);
      if (plugin && plugin.extensions && plugin.parse) {
        plugins.push(parserStrategy.createParserStrategy(plugin));
      }
    } catch (e) {
      console.warn("wavi: could not load plugin \"" + mod + "\": " + (e && e.message ? e.message : e));
    }
  });
  return plugins;
}

function getParsers(cfg) {
  var plugins = loadPlugins(cfg || {});
  return builtinParsers.concat(plugins);
}

module.exports = {
  getParsers: getParsers
};

