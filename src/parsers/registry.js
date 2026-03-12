"use strict";
var path = require("path");

var html_parser = require("./html");
var css_parser = require("./css");
var javascript_parser = require("./javascript");

/**
 * Built-in parsers. Each parser:
 *  - name: string
 *  - extensions: string[]
 *  - parse: (target) => Promise<void>
 */
var builtinParsers = [
  {
    name: "html",
    extensions: ["html"],
    parse: function (fileClass) {
      return html_parser.operation_html(fileClass);
    }
  },
  {
    name: "css",
    extensions: ["css"],
    parse: function (fileClass) {
      return css_parser.operation_css(fileClass);
    }
  },
  {
    name: "javascript",
    extensions: ["js", "ts", "tsx", "jsx"],
    parse: function (filePath) {
      return javascript_parser.operation(filePath);
    }
  }
];

function loadPlugins(cfg) {
  var plugins = [];
  if (!cfg || !cfg.plugins || !Array.isArray(cfg.plugins)) return plugins;
  cfg.plugins.forEach(function (mod) {
    try {
      var plugin = require(mod);
      if (plugin && plugin.extensions && plugin.parse) {
        plugins.push(plugin);
      }
    } catch (e) {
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

