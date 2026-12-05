"use strict";
// parseJs: a `.js` file with JSX in it parses (fallback to the jsx language),
// and files that fail both ways still throw the plain-JS error.
var assert = require("assert");
var parseJs = require("../src/lib/parseJs");

describe("parseJs: JSX in .js files", function () {
  it("parses JSX in a .js file via the jsx fallback", function () {
    var ast = parseJs.parseProgram(
      "export default function Home() { return <main><h1>Hi</h1></main>; }\n",
      "pages/index.js", { locations: true });
    assert.strictEqual(ast.body.length, 1);
    assert.strictEqual(ast.body[0].type, "ExportDefaultDeclaration");
  });

  it("still parses plain .js, and still throws on real syntax errors", function () {
    var ast = parseJs.parseProgram("var x = 1 < 2;\n", "lib/a.js", { locations: true });
    assert.strictEqual(ast.body.length, 1);
    assert.throws(function () {
      parseJs.parseProgram("export default function ( {\n", "lib/broken.js");
    }, /Expected/);
  });

  it("parses JSX in a CommonJS-wrapped .js file", function () {
    var ast = parseJs.parseProgram(
      "module.exports = function () { return <div/>; };\n",
      "lib/c.js", { locations: true });
    assert.ok(ast.body.length >= 1);
  });
});
