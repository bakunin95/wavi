"use strict";
var path = require("path");

var html_parser = require("./html");
var css_parser = require("./css");
// Use the modern Babel-based parser for JS/TS/JSX.
var javascript_parser = require("./javascript_babel");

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
      // current html parser expects an identified file object (with name, key, cluster)
      return html_parser.operation_html(fileClass);
    }
  },
  {
    name: "css",
    extensions: ["css"],
    parse: function (fileClass) {
      // current css parser expects an identified file object (with name, key, cluster)
      return css_parser.operation_css(fileClass);
    }
  },
  {
    name: "javascript",
    extensions: ["js", "ts", "tsx", "jsx"],
    parse: function (filePath) {
      // current javascript parser expects the file path string
      return javascript_parser.operation(filePath);
    }
  }
];

/**
 * Load plugin parsers from config (array of module names or paths).
 * Each plugin should export an object with the same shape as builtin parsers.
 */
function loadPlugins(cfg) {
  var plugins = [];
  if (!cfg || !cfg.plugins || !Array.isArray(cfg.plugins)) return plugins;
  cfg.plugins.forEach(function (mod) {
    try {
      // allow absolute/relative or bare specifier
      var plugin = require(mod);
      if (plugin && plugin.extensions && plugin.parse) {
        plugins.push(plugin);
      }
    } catch (e) {
      // ignore plugin load errors; can be reported later if needed
    }
  });
  return plugins;
}

/**
 * Get all active parsers (built-in + plugins) for this configuration.
 * @param {object} cfg
 * @returns {Array}
 */
function getParsers(cfg) {
  var plugins = loadPlugins(cfg || {});
  return builtinParsers.concat(plugins);
}

module.exports = {
  getParsers: getParsers
};

