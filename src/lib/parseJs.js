"use strict";
// JavaScript/TypeScript parsing with oxc-parser (Rust, shipped as an npm package). Returns an ESTree Program.
var path = require("path");
var oxc = require("oxc-parser");
var astWalk = require("./astWalk");

/** oxc language for a file, chosen by extension. TypeScript is parsed directly, no transpile step. */
function languageFor(filePath) {
  var ext = path.extname(filePath || "").toLowerCase();
  // Declaration files allow `const x: T;` without an initializer, which only the dts mode accepts.
  if (/\.d\.[cm]?ts$/i.test(filePath || "")) return "dts";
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
var CJS_HEAD = "function __wavi_cjs__() {";

// A `.js` file that fails as plain JS is retried as JSX before giving up:
// Pages Router pages and most React components are `.js` files with JSX in
// them, and the extension alone cannot tell them apart from plain scripts.
// The retry only fires when the plain parse already failed, so files that
// parse as JS are never re-interpreted.
function tryParse(name, code, lang, sourceType, locations) {
  var result = oxc.parseSync(name, code, { lang: lang, sourceType: sourceType });
  if (result.errors && result.errors.length) return { error: result.errors[0] };
  var program = result.program;
  if (locations) addLocations(program, code);
  return { program: program };
}

function parseProgram(code, filePath, options) {
  var name = filePath || "input.js";
  var lang = languageFor(filePath);
  var locations = !!(options && options.locations);
  var first = tryParse(name, code, lang, "module", locations);
  if (first.program) return first.program;
  // CommonJS files may use a top-level return (wavi's own bin/wavi does), which is not valid in a module.
  // Parse them as the body of a function. The head has no line break, so line numbers stay the same.
  // A #! line is only valid at the very start of a file, so turn it into a comment of the same length.
  var text = code.indexOf("#!") === 0 ? "//" + code.slice(2) : code;
  var wrapped = CJS_HEAD + text + "\n}";
  var cjs = tryParse(name, wrapped, lang, "module", locations);
  if (cjs.program) {
    var fn = cjs.program.body[0];
    return {
      type: "Program",
      sourceType: "script",
      start: 0,
      end: code.length,
      body: fn.body.body
    };
  }
  if (lang === "js") {
    var jsx = tryParse(name, code, "jsx", "module", locations);
    if (jsx.program) return jsx.program;
    var jsxCjs = tryParse(name, wrapped, "jsx", "module", locations);
    if (jsxCjs.program) {
      var jsxFn = jsxCjs.program.body[0];
      return {
        type: "Program",
        sourceType: "script",
        start: 0,
        end: code.length,
        body: jsxFn.body.body
      };
    }
  }
  throw new Error((first.error && first.error.message) || "parse error");
}

module.exports = { parseProgram: parseProgram, languageFor: languageFor };
