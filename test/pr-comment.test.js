"use strict";
// PR comment upsert: the comment body is built from the generated diagram, and
// the existing comment is found by its hidden marker so every push updates
// the same comment instead of posting a new one.
var assert = require("assert");

var comment = require("../scripts/wavi-pr-comment");

var DIAGRAM =
  "%% WAVI architecture — 8 files, 11 file-to-file edges.\n" +
  "%%{init: {\"flowchart\": {\"nodeSpacing\": 16, \"rankSpacing\": 24}}}%%\n" +
  "flowchart LR\n" +
  "  File_a_html[\"a.html\"]\n";

describe("pr comment", function () {
  it("builds a body with the marker, the counts and the diagram in a mermaid fence", function () {
    var body = comment.buildCommentBody(DIAGRAM, { headSha: "abc1234def" });
    assert.ok(body.indexOf(comment.MARKER) === 0, "marker first");
    assert.ok(body.indexOf("8 files, 11 file-to-file edges") !== -1, "counts line");
    assert.ok(body.indexOf("```mermaid\n" + DIAGRAM.trim() + "\n```") !== -1, "fenced diagram");
    assert.ok(body.indexOf("abc1234") !== -1, "short commit sha");
    assert.ok(body.indexOf("updated on every push") !== -1, "states the update promise");
  });

  it("still builds a body when the diagram has no counts header", function () {
    var body = comment.buildCommentBody("flowchart LR\n  A-->B\n");
    assert.ok(body.indexOf("One node per file") !== -1);
  });

  it("refuses a diagram that would exceed GitHub's comment limit", function () {
    var big = "%% WAVI architecture — 1 file.\n" + "x".repeat(comment.MAX_BODY);
    assert.throws(function () { comment.buildCommentBody(big); }, /over GitHub's 65536 limit/);
  });

  it("finds the existing comment by marker and ignores the others", function () {
    var mine = { id: 7, body: "hello\n" + comment.MARKER + "\n## WAVI architecture" };
    var other = { id: 8, body: "nice PR!" };
    assert.strictEqual(comment.findComment([other, mine]), mine);
    assert.strictEqual(comment.findComment([other]), null);
    assert.strictEqual(comment.findComment([]), null);
  });
});
