var assert = require("assert");
var graph = require("../src/lib/graph");

describe("classDiagram escaping", function () {
  it("escapes braces in member lines so the diagram still parses", function () {
    // A cache key template like session:{sid} opens a struct in the
    // classDiagram grammar and mermaid rejects the whole diagram (while
    // still drawing a partial SVG), so braces become Mermaid entities.
    assert.strictEqual(
      graph.sanitizeMermaidLine("+cache session:{sid} — op=read"),
      "+cache session:#123;sid#125; — op=read"
    );
  });

  it("escapes quotes and a literal hash so nothing is decoded as an entity", function () {
    assert.strictEqual(graph.sanitizeMermaidLine('+say "hi"'), "+say #quot;hi#quot;");
    assert.strictEqual(graph.sanitizeMermaidLine("literal #123; stays literal"), "literal #35;123; stays literal");
  });

  it("leaves a CSS hex colour untouched", function () {
    // #ccc is not an entity (no trailing ;) — escaping it broke the committed
    // example diagram (diagram-up-to-date check on PR #78).
    assert.strictEqual(graph.sanitizeMermaidLine("+background-color = #ccc"), "+background-color = #ccc");
  });

  it("createMermaid emits no raw braces in a cache capability line", function () {
    var mmd = graph.createMermaid({}, [{
      key: 1,
      name: "lib/redis.js",
      file: "lib/redis.js",
      type: "js",
      is_global: true,
      capabilities: [{ kind: "cache", name: "session:{sid}", detail: "op=read" }],
      properties: [],
      methods: []
    }], []);
    var member = mmd.split("\n").filter(function (l) { return l.indexOf("cache session") !== -1; });
    assert.strictEqual(member.length, 1);
    assert.strictEqual(member[0].indexOf("{sid}"), -1, "raw braces survive in the diagram: " + member[0]);
    assert.ok(member[0].indexOf("#123;sid#125;") !== -1, "escaped key missing: " + member[0]);
  });
});
