"use strict";
var path = require("path");
var constants = require("./constants");

var FILE_TYPES = constants.FILE_TYPES;
var DOMAIN_KEYWORD_GROUPS = constants.DOMAIN_KEYWORD_GROUPS;
var LOW_LEVEL_PATH_SEGMENTS = constants.LOW_LEVEL_PATH_SEGMENTS;
var HIGH_LEVEL_PATH_SEGMENTS = constants.HIGH_LEVEL_PATH_SEGMENTS;
var CONCEPT_KEYWORD_GROUPS = constants.CONCEPT_KEYWORD_GROUPS;

function tarjanSCC(n, edges) {
  var adj = [];
  for (var i = 0; i < n; i++) adj[i] = [];
  edges.forEach(function (e) {
    adj[e.from].push(e.to);
  });
  var index = 0;
  var stack = [];
  var indices = [];
  var lowlinks = [];
  var onStack = [];
  var sccs = [];
  for (var i = 0; i < n; i++) {
    indices[i] = -1;
    onStack[i] = false;
  }
  function strongconnect(v) {
    indices[v] = index;
    lowlinks[v] = index;
    index++;
    stack.push(v);
    onStack[v] = true;
    for (var j = 0; j < adj[v].length; j++) {
      var w = adj[v][j];
      if (indices[w] === -1) {
        strongconnect(w);
        lowlinks[v] = Math.min(lowlinks[v], lowlinks[w]);
      } else if (onStack[w]) {
        lowlinks[v] = Math.min(lowlinks[v], indices[w]);
      }
    }
    if (lowlinks[v] === indices[v]) {
      var scc = [];
      var w;
      do {
        w = stack.pop();
        onStack[w] = false;
        scc.push(w);
      } while (w !== v);
      sccs.push(scc);
    }
  }
  for (var v = 0; v < n; v++) {
    if (indices[v] === -1) strongconnect(v);
  }
  return sccs;
}

function getNamingStyle(name) {
  if (!name || typeof name !== "string") return "unknown";
  var s = name.replace(/\.(js|ts|jsx|tsx|html|css)$/i, "");
  if (/^[a-z][a-zA-Z0-9]*$/.test(s) && s === s.replace(/([A-Z])/g, "_$1").toLowerCase()) return "camelCase";
  if (/^[A-Z][a-zA-Z0-9]*$/.test(s)) return "PascalCase";
  if (/^[a-z][a-z0-9]*(-[a-z0-9]+)*$/.test(s)) return "kebab-case";
  if (/^[a-z][a-z0-9]*(_[a-z0-9]+)*$/.test(s)) return "snake_case";
  return "unknown";
}

function getLayer(pathOrName, layerNames) {
  if (!pathOrName || !layerNames || !layerNames.length) return null;
  var s = (pathOrName || "").toLowerCase();
  var basename = path.basename(s).replace(/\.(js|ts|jsx|tsx)$/i, "");
  for (var i = 0; i < layerNames.length; i++) {
    var layer = layerNames[i].toLowerCase();
    if (s.indexOf(layer) !== -1 || basename.indexOf(layer) !== -1) return layer;
  }
  return null;
}

function getMethodDomainGroup(methodName) {
  if (!methodName || typeof methodName !== "string") return null;
  var lower = methodName.toLowerCase();
  for (var g = 0; g < DOMAIN_KEYWORD_GROUPS.length; g++) {
    for (var k = 0; k < DOMAIN_KEYWORD_GROUPS[g].length; k++) {
      if (lower.indexOf(DOMAIN_KEYWORD_GROUPS[g][k]) !== -1) return g;
    }
  }
  return null;
}

function looksLikeDomainNode(name) {
  if (!name) return false;
  var n = name.toLowerCase();
  return /service|manager|handler|controller|processor$/i.test(n) || n.indexOf("service") !== -1 || n.indexOf("manager") !== -1;
}

function looksLikeInfrastructure(name) {
  if (!name) return false;
  var n = name.toLowerCase();
  return /sql|connection|driver|redis|kafka|httpclient|pool|repository|adapter|impl$/i.test(n) ||
    n.indexOf("sql") !== -1 || n.indexOf("connection") !== -1 || n.indexOf("driver") !== -1;
}

function getNamePrefix(nodeName) {
  if (!nodeName || typeof nodeName !== "string") return null;
  var match = nodeName.match(/^([A-Z][a-z0-9]+)/);
  return match ? match[1].toLowerCase() : null;
}

function getRoleSuffix(nodeName) {
  if (!nodeName || typeof nodeName !== "string") return null;
  var match = nodeName.match(/(Service|Manager|Handler|Processor|Controller|Helper|Repository|DTO|Entity|Response|Model)$/i);
  return match ? match[1].toLowerCase() : null;
}

function getPathDomain(pathStr) {
  if (!pathStr) return null;
  var p = pathStr.replace(/\\/g, "/");
  var parts = p.split("/");
  var segment = (parts[parts.length - 2] || "").toLowerCase().replace(/s$/, "");
  if (!segment || segment.length < 2) return null;
  if (/^(lib|src|dist|node_modules|parsers|parser|utils|components|helpers)$/.test(segment)) return null;
  return segment;
}

function getPathLayer(pathStr) {
  if (!pathStr) return null;
  var p = (pathStr || "").toLowerCase().replace(/\\/g, "/");
  for (var i = 0; i < LOW_LEVEL_PATH_SEGMENTS.length; i++) {
    if (p.indexOf("/" + LOW_LEVEL_PATH_SEGMENTS[i] + "/") !== -1 || p.indexOf("\\" + LOW_LEVEL_PATH_SEGMENTS[i] + "\\") !== -1) return "low";
  }
  for (var j = 0; j < HIGH_LEVEL_PATH_SEGMENTS.length; j++) {
    if (p.indexOf("/" + HIGH_LEVEL_PATH_SEGMENTS[j] + "/") !== -1 || p.indexOf("\\" + HIGH_LEVEL_PATH_SEGMENTS[j] + "\\") !== -1) return "high";
  }
  return null;
}

/**
 * Count the concept groups (cache, parser, output, ...) that a set of member names touches.
 * Only the name of each member counts: parameter lists are dropped, and a keyword must match a whole
 * word (camelCase and snake_case split), so "options" does not match "config" by accident and "already" does not match "read".
 */
function memberWords(str) {
  var name = String(str).replace(/\(.*$/, "").replace(/^[+#~-]+/, "");
  return name.replace(/([a-z0-9])([A-Z])/g, "$1 $2").split(/[^A-Za-z0-9]+/).map(function (w) { return w.toLowerCase(); }).filter(Boolean);
}

function countConceptGroups(strings) {
  if (!strings || !strings.length) return 0;
  var words = {};
  strings.forEach(function (s) { memberWords(s).forEach(function (w) { words[w] = true; }); });
  var count = 0;
  for (var g = 0; g < CONCEPT_KEYWORD_GROUPS.length; g++) {
    for (var k = 0; k < CONCEPT_KEYWORD_GROUPS[g].length; k++) {
      if (words[CONCEPT_KEYWORD_GROUPS[g][k]]) { count++; break; }
    }
  }
  return count;
}

function normalizeMethodName(m) {
  var s = (typeof m === "string" ? m : String(m)).toLowerCase();
  return s.replace(/^(public|private|protected)/, "").replace(/\(.*$/, "").trim();
}

function getMethodParamCount(methodStr) {
  if (!methodStr || typeof methodStr !== "string") return 0;
  var match = methodStr.match(/\(([^)]*)\)/);
  if (!match || !match[1]) return 0;
  return match[1].split(",").map(function (s) { return s.trim(); }).filter(Boolean).length;
}

function hasMethodMatching(node, pattern) {
  if (!node || !node.methods || !node.methods.length) return false;
  var isRegex = pattern instanceof RegExp;
  for (var i = 0; i < node.methods.length; i++) {
    var m = (node.methods[i] && node.methods[i].toLowerCase()) || "";
    if (isRegex) { if (pattern.test(m)) return true; } else if (m.indexOf(pattern.toLowerCase()) !== -1) return true;
  }
  return false;
}

function hasPropertyMatching(node, pattern) {
  if (!node || !node.properties || !node.properties.length) return false;
  var isRegex = pattern instanceof RegExp;
  for (var i = 0; i < node.properties.length; i++) {
    var p = (node.properties[i] && node.properties[i].toLowerCase()) || "";
    if (isRegex) { if (pattern.test(p)) return true; } else if (p.indexOf(pattern.toLowerCase()) !== -1) return true;
  }
  return false;
}

function getNormalizedMethodNames(node) {
  if (!node || !node.methods || !node.methods.length) return [];
  return node.methods.map(normalizeMethodName).filter(Boolean);
}

function isEntry(node, entryBasenames, entryPaths) {
  var p = node.path || node.name || "";
  if (entryPaths && entryPaths.indexOf(p.split(path.sep).join("/")) !== -1) return true;
  var base = path.basename(p);
  return !!(entryBasenames && entryBasenames.indexOf(base) !== -1);
}

function isFileNode(node) {
  return node && FILE_TYPES.indexOf(node.type) !== -1;
}

function isClassNode(node) {
  return node && node.type === "class";
}

module.exports = {
  tarjanSCC: tarjanSCC,
  getNamingStyle: getNamingStyle,
  getLayer: getLayer,
  getMethodDomainGroup: getMethodDomainGroup,
  looksLikeDomainNode: looksLikeDomainNode,
  looksLikeInfrastructure: looksLikeInfrastructure,
  getNamePrefix: getNamePrefix,
  getRoleSuffix: getRoleSuffix,
  getPathDomain: getPathDomain,
  getPathLayer: getPathLayer,
  countConceptGroups: countConceptGroups,
  normalizeMethodName: normalizeMethodName,
  getMethodParamCount: getMethodParamCount,
  hasMethodMatching: hasMethodMatching,
  hasPropertyMatching: hasPropertyMatching,
  getNormalizedMethodNames: getNormalizedMethodNames,
  isEntry: isEntry,
  isFileNode: isFileNode,
  isClassNode: isClassNode
};
