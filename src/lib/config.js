"use strict";
// Leaf module: no outgoing imports; provides config load and defaults for the analyzer.
var path = require("path");
var fs = require("fs");

var defaultConfig = {
  extensions: ["js", "ts", "tsx", "jsx", "html", "css"],
  excludeDirs: ["node_modules"],
  includeNodeModules: false,
  clusters: null
};

/**
 * Resolve config path: websiteFolder/wavi.config.json or cwd/wavi.config.json
 * @param {string} websiteFolder - Root folder to analyze
 * @param {string} [configPath] - Optional explicit config path from CLI
 * @returns {string|null} - Resolved config file path or null
 */
function resolveConfigPath(websiteFolder, configPath) {
  if (configPath) {
    var resolved = path.resolve(configPath);
    try {
      if (fs.statSync(resolved).isFile()) return resolved;
    } catch (e) {}
    return null;
  }
  var inProject = path.join(websiteFolder, "wavi.config.json");
  try {
    if (fs.statSync(inProject).isFile()) return inProject;
  } catch (e) {}
  var cwd = path.join(process.cwd(), "wavi.config.json");
  try {
    if (fs.statSync(cwd).isFile()) return cwd;
  } catch (e) {}
  return null;
}

/**
 * Load and merge config. Does not throw; returns defaults on missing/invalid.
 * @param {string} websiteFolder - Root folder to analyze
 * @param {string} [configPath] - Optional explicit config path
 * @returns {{ extensions: string[], excludeDirs: string[], includeNodeModules: boolean }}
 */
function loadConfig(websiteFolder, configPath) {
  var configPathToUse = resolveConfigPath(websiteFolder, configPath);
  if (!configPathToUse) return Object.assign({}, defaultConfig);

  try {
    var content = fs.readFileSync(configPathToUse, "utf8");
    var data = JSON.parse(content);
    var configDir = path.dirname(configPathToUse);
    return {
      extensions: Array.isArray(data.extensions) ? data.extensions : defaultConfig.extensions,
      excludeDirs: Array.isArray(data.excludeDirs) ? data.excludeDirs : defaultConfig.excludeDirs,
      includeNodeModules: typeof data.includeNodeModules === "boolean" ? data.includeNodeModules : defaultConfig.includeNodeModules,
      // Manual cluster regrouping (see docs/CLUSTERS.md). Passed through raw; the clusters
      // module validates it and warns about bad shapes instead of failing.
      clusters: data.clusters && typeof data.clusters === "object" && !Array.isArray(data.clusters) ? data.clusters : null,
      // Relative plugin paths ("./my-plugin.js") are relative to the config file; package names are left as they are.
      plugins: Array.isArray(data.plugins)
        ? data.plugins.map(function (p) {
            return typeof p === "string" && /^\.{1,2}[\\/]/.test(p) ? path.resolve(configDir, p) : p;
          })
        : []
    };
  } catch (e) {
    return Object.assign({}, defaultConfig);
  }
}

module.exports = {
  loadConfig: loadConfig,
  resolveConfigPath: resolveConfigPath,
  defaultConfig: defaultConfig
};
