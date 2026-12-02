"use strict";
// PR comment upsert: the comment body is built from the generated diagram, and
// the existing comment is found by its hidden marker so every push updates
// the same comment instead of posting a new one.
var assert = require("assert");
var cp = require("child_process");
var fs = require("fs");
var os = require("os");
var path = require("path");
var zlib = require("zlib");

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

  it("links to a full-size view of the diagram in Mermaid Live", function () {
    var url = comment.mermaidLiveUrl(DIAGRAM);
    assert.ok(url.indexOf("https://mermaid.live/view#pako:") === 0, url.slice(0, 60));
    // Round-trip: the link must decode to the same diagram — this is the
    // format Mermaid Live's own "Copy link" produces, so it opens there.
    var payload = url.slice("https://mermaid.live/view#pako:".length)
      .replace(/-/g, "+").replace(/_/g, "/");
    var state = JSON.parse(zlib.inflateSync(Buffer.from(payload, "base64")).toString("utf8"));
    assert.strictEqual(state.code, DIAGRAM.trim());
    // The mermaid config must be a JSON string, not an object: Mermaid Live
    // JSON.parses it on load, and an object makes the link fail to load.
    assert.strictEqual(typeof state.mermaid, "string");
    assert.deepStrictEqual(JSON.parse(state.mermaid), { theme: "default" });
  });

  it("puts the full-size link above the diagram in the comment body", function () {
    var body = comment.buildCommentBody(DIAGRAM, { headSha: "abc1234def" });
    var link = body.indexOf("[View full size](https://mermaid.live/view#pako:");
    assert.ok(link !== -1, "no full-size link in body");
    assert.ok(link < body.indexOf("```mermaid"), "link must come before the diagram, not after it");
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

  it("names the head commit from WAVI_HEAD_SHA, not the merge commit in GITHUB_SHA", function () {
    // The runner sets GITHUB_SHA to the merge commit for pull_request events
    // and a step cannot override it, so the action passes the head SHA in
    // WAVI_HEAD_SHA. The script must prefer it — otherwise the workflow and
    // the poller stamp different SHAs and keep rewriting each other's comment.
    var tmp = fs.mkdtempSync(path.join(os.tmpdir(), "wavi-comment-sha-"));
    var diagramPath = path.join(tmp, "diagram.mmd");
    fs.writeFileSync(diagramPath, DIAGRAM, "utf8");
    var out = cp.execFileSync(process.execPath,
      [path.resolve(__dirname, "..", "scripts", "wavi-pr-comment.js"), diagramPath, "--dry-run"],
      {
        encoding: "utf8",
        env: Object.assign({}, process.env, {
          WAVI_HEAD_SHA: "7c1076e78797bac8d77127959036e3efe1d4c747",
          GITHUB_SHA: "95b3ce7000000000000000000000000000000000"
        })
      });
    assert.ok(out.indexOf("7c1076e") !== -1, "footer names the head commit: " + out);
    assert.ok(out.indexOf("95b3ce7") === -1, "footer must not name the merge commit: " + out);
    fs.rmSync(tmp, { recursive: true, force: true });
  });
});
