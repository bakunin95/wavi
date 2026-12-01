"use strict";
// Leaf module: no outgoing imports; provides source-code rules (empty catch, etc.) for the recommendation engine.
var fs = require("fs");
var path = require("path");
var acorn = require("acorn");
var acornWalk = require("acorn-walk");

var DEFAULT_SWITCH_CASE_LIMIT = 10;
var DEFAULT_NESTING_DEPTH_LIMIT = 4;

/**
 * Parse JS code with same options as wavi's JS parser. Returns AST or null on error.
 */
function parseCode(code, filePath) {
  try {
    return acorn.parse(code, {
      ecmaVersion: "latest",
      sourceType: "module",
      locations: true
    });
  } catch (e) {
    return null;
  }
}

/**
 * Check if a catch block body rethrows the error (throw e; or throw err; etc.).
 */
function bodyRethrows(body, paramName) {
  if (!body || !body.body || !body.body.length) return false;
  var rethrows = false;
  acornWalk.simple(body, {
    ThrowStatement: function (node) {
      if (node.argument && node.argument.type === "Identifier" && node.argument.name === paramName) {
        rethrows = true;
      }
    }
  });
  return rethrows;
}

/**
 * Run AST-based source code rules on a single file. Returns array of findings (no rule grouping).
 */
function analyzeFile(filePath, code, options) {
  var ast = parseCode(code, filePath);
  if (!ast) return [];
  var findings = [];
  var switchCaseLimit = (options && options.switchCaseLimit !== undefined) ? options.switchCaseLimit : DEFAULT_SWITCH_CASE_LIMIT;
  var nestingLimit = (options && options.nestingDepthLimit !== undefined) ? options.nestingDepthLimit : DEFAULT_NESTING_DEPTH_LIMIT;

  function add(ruleId, title, severity, message, loc) {
    findings.push({
      ruleId: ruleId,
      title: title,
      severity: severity || "info",
      path: filePath,
      message: message,
      line: loc && loc.start ? loc.start.line : null
    });
  }

  // SC-1 / 13: Empty catch block
  acornWalk.simple(ast, {
    CatchClause: function (node) {
      var body = node.body;
      if (!body || !body.body) return;
      if (body.body.length === 0) {
        add("sc-empty-catch", "Empty Catch Block", "medium", "Either log or rethrow this exception.", node.body.loc);
      }
    }
  });

  // SC-20: Catching generic exception (catch (e) without rethrow)
  acornWalk.simple(ast, {
    CatchClause: function (node) {
      var body = node.body;
      if (!body || body.body.length === 0) return;
      var param = node.param;
      var paramName = null;
      if (param && param.type === "Identifier") paramName = param.name;
      if (!paramName) return;
      var generic = /^(e|err|error|ex)$/i.test(paramName);
      if (generic && !bodyRethrows(body, paramName)) {
        add("sc-generic-catch", "Catching Generic Exception", "info", "Avoid catching generic exception types; catch specific types or rethrow.", node.loc);
      }
    }
  });

  // SC-18: Switch statements too large
  acornWalk.simple(ast, {
    SwitchStatement: function (node) {
      var cases = node.cases ? node.cases.length : 0;
      if (cases > switchCaseLimit) {
        add("sc-switch-too-large", "Switch Statements Too Large", "info", "Reduce the number of case clauses (" + cases + " > " + switchCaseLimit + "). Split or use map/strategy.", node.loc);
      }
    }
  });

  // SC-17: Nested control flow too deep (count control-flow ancestors per node)
  var maxNesting = 0;
  var controlTypes = { IfStatement: 1, ForStatement: 1, WhileStatement: 1, ForInStatement: 1, ForOfStatement: 1, TryStatement: 1, SwitchStatement: 1 };
  acornWalk.ancestor(ast, {
    IfStatement: countDepth,
    ForStatement: countDepth,
    WhileStatement: countDepth,
    ForInStatement: countDepth,
    ForOfStatement: countDepth,
    TryStatement: countDepth,
    SwitchStatement: countDepth
  });
  function countDepth(node, ancestors) {
    var depth = 0;
    for (var i = 0; i < ancestors.length; i++) if (controlTypes[ancestors[i].type]) depth++;
    if (depth > maxNesting) maxNesting = depth;
  }
  if (maxNesting > nestingLimit) {
    add("sc-nesting-too-deep", "Nested Control Flow Too Deep", "info", "Refactor to reduce nesting (max depth " + maxNesting + " > " + nestingLimit + "). Use early returns or extract functions.", null);
  }

  // Simple regex-based checks (no AST): hardcoded config pattern, sensitive log pattern
  if (/const\s+[A-Z_][A-Z0-9_]*\s*=\s*["']\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}/m.test(code)) {
    add("sc-hardcoded-config", "Hardcoded Configuration", "info", "Use environment variables or config files instead of literal host/URL.", null);
  }
  if (/log\s*\([^)]*password|console\.(log|info|debug)\s*\([^)]*password/i.test(code)) {
    add("sc-sensitive-log", "Sensitive Data in Logs", "high", "Sensitive information should not be logged.", null);
  }

  return findings;
}

/**
 * Group findings by ruleId and convert to recommendation engine format.
 */
function groupByRule(findings) {
  var byRule = {};
  findings.forEach(function (f) {
    if (!byRule[f.ruleId]) {
      byRule[f.ruleId] = { ruleId: f.ruleId, title: f.title, severity: f.severity, items: [] };
    }
    byRule[f.ruleId].items.push({
      path: f.path,
      name: path.basename(f.path),
      message: f.message + (f.line ? " (line " + f.line + ")" : "")
    });
  });
  return Object.keys(byRule).map(function (k) { return byRule[k]; });
}

/**
 * Run source-code rules on a list of JS file paths. Returns { recommendations: [...] } in same shape as runRules().
 * @param {string[]} filePaths - Absolute paths to JS files
 * @param {Object} options - switchCaseLimit, nestingDepthLimit
 * @returns {{ recommendations: Array }}
 */
function runSourceCodeRules(filePaths, options) {
  var allFindings = [];
  filePaths.forEach(function (filePath) {
    if (!filePath || !fs.existsSync(filePath)) return;
    var code;
    try {
      code = fs.readFileSync(filePath, "utf8");
    } catch (e) {
      return;
    }
    var findings = analyzeFile(filePath, code, options || {});
    allFindings = allFindings.concat(findings);
  });
  var recommendations = groupByRule(allFindings);
  return { recommendations: recommendations };
}

module.exports = {
  runSourceCodeRules: runSourceCodeRules,
  analyzeFile: analyzeFile
};
