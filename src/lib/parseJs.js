"use strict";
// JavaScript/TypeScript parsing with oxc-parser (Rust, shipped as an npm package). Returns an ESTree Program.
var path = require("path");
var oxc = require("oxc-parser");
var astWalk = require("./astWalk");

/** oxc language for a file, chosen by extension. TypeScript is parsed directly, no transpile step. */
function languageFor(filePath) {
  var ext = path.extname(filePath || "").toLowerCase();
  if (ext === ".ts") return "ts";
  if (ext === ".tsx") return "tsx";
  if (ext === ".jsx") return "jsx";
  return "js";
}

/** Add `loc` ({ start: {line, column}, end: {line, column} }) to every node, as acorn did with locations: true. */
function addLocations(program, code) {
  var lineStarts = [0];
  for (var i = 0; i < code.length; i++) {
    if (code.charCodeAt(i) === 10) lineStarts.push(i + 1);
  }
  function position(offset) {
    var lo = 0;
    var hi = lineStarts.length - 1;
    while (lo < hi) {
      var mid = (lo + hi + 1) >> 1;
      if (lineStarts[mid] <= offset) lo = mid;
      else hi = mid - 1;
    }
    return { line: lo + 1, column: offset - lineStarts[lo] };
  }
  (function visit(node) {
    if (typeof node.start === "number" && typeof node.end === "number") {
      node.loc = { start: position(node.start), end: position(node.end) };
    }
    astWalk.childNodes(node).forEach(visit);
  })(program);
}

/**
 * Parse source text. Throws an Error with the first syntax error message.
 * @param {string} code - Source text
 * @param {string} filePath - Used for the language choice (extension)
 * @param {{ locations?: boolean }} [options]
 * @returns {Object} ESTree Program node
 */
function parseProgram(code, filePath, options) {
  var result = oxc.parseSync(filePath || "input.js", code, {
    lang: languageFor(filePath),
    sourceType: "module"
  });
  if (result.errors && result.errors.length) {
    throw new Error(result.errors[0].message || "parse error");
  }
  var program = result.program;
  if (options && options.locations) addLocations(program, code);
  return program;
}

module.exports = { parseProgram: parseProgram, languageFor: languageFor };
