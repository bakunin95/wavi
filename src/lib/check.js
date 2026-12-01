"use strict";
// Leaf module: compares a freshly generated Mermaid diagram with the committed one.
var fs = require("fs");

/**
 * Normalise Mermaid text so that only real structural differences count.
 * Lines are trimmed, blank lines dropped, and the order is ignored: parser timing can change the
 * order of relations and classes between runs, which must not make a check fail.
 * @param {string} text
 * @returns {string[]} sorted lines
 */
function normaliseLines(text) {
  return String(text)
    .split(/\r?\n/)
    .map(function (line) { return line.trim(); })
    .filter(function (line) { return line !== ""; })
    .sort();
}

/**
 * Compare two Mermaid texts.
 * @param {string} committed - Text currently stored in the repo
 * @param {string} generated - Text produced by the current code
 * @returns {{ upToDate: boolean, added: string[], removed: string[] }}
 */
function compareDiagrams(committed, generated) {
  var a = normaliseLines(committed);
  var b = normaliseLines(generated);
  var countA = {};
  var countB = {};
  a.forEach(function (l) { countA[l] = (countA[l] || 0) + 1; });
  b.forEach(function (l) { countB[l] = (countB[l] || 0) + 1; });
  var added = [];
  var removed = [];
  Object.keys(countB).forEach(function (l) {
    for (var i = (countA[l] || 0); i < countB[l]; i++) added.push(l);
  });
  Object.keys(countA).forEach(function (l) {
    for (var i = (countB[l] || 0); i < countA[l]; i++) removed.push(l);
  });
  return { upToDate: added.length === 0 && removed.length === 0, added: added, removed: removed };
}

/**
 * Read the committed diagram and compare it with a generated one.
 * @param {string} committedPath - Diagram file in the repo
 * @param {string} generatedPath - Freshly generated diagram
 * @returns {{ upToDate: boolean, added: string[], removed: string[], missing: boolean }}
 */
function checkDiagram(committedPath, generatedPath) {
  var generated = fs.readFileSync(generatedPath, "utf8");
  var committed;
  try {
    committed = fs.readFileSync(committedPath, "utf8");
  } catch (e) {
    return { upToDate: false, added: [], removed: [], missing: true };
  }
  var result = compareDiagrams(committed, generated);
  result.missing = false;
  return result;
}

module.exports = { compareDiagrams: compareDiagrams, checkDiagram: checkDiagram, normaliseLines: normaliseLines };
