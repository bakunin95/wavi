"use strict";
// Architecture rules: forbid, noCycles, maxFanOut, baselines, SARIF.
var assert = require("assert");
var cp = require("child_process");
var fs = require("fs");
var os = require("os");
var path = require("path");

var rulesLib = require("../src/lib/rules");

var BIN = path.resolve(__dirname, "..", "bin", "wavi");

function fileNode(file) {
  return { id: "file:" + file, name: file, type: "Global", file: file, path: file, isGlobal: true, capabilities: [] };
}

function graph(files, edges) {
  var nodes = {};
  files.forEach(function (f) { nodes["file:" + f] = fileNode(f); });
  return {
    nodes: nodes,
    edges: edges.map(function (e) {
      return { id: e[0] + ">" + e[1] + ":" + e[2], from: "file:" + e[0], to: "file:" + e[1], relationship: e[2], label: e[2] };
    })
  };
}

describe("rules", function () {
  it("matches globs: ** crosses folders, * stays in one folder", function () {
    assert.strictEqual(rulesLib.globMatch("src/pages/**", "src/pages/home.js"), true);
    assert.strictEqual(rulesLib.globMatch("src/pages/**", "src/pages/nested/home.js"), true);
    assert.strictEqual(rulesLib.globMatch("src/pages/*", "src/pages/nested/home.js"), false);
    assert.strictEqual(rulesLib.globMatch("**/*.html", "a/b/c.html"), true);
    assert.strictEqual(rulesLib.globMatch("*.html", "a/b.html"), false);
    assert.strictEqual(rulesLib.globMatch("src/**", "src"), true);
  });

  it("flags a forbidden edge with a stable id", function () {
    var g = graph(["pages/home.js", "server/db.js"], [["pages/home.js", "server/db.js", "jsImport"]]);
    var result = rulesLib.evaluateRules(g, { forbid: [{ from: "pages/**", to: "server/**" }], noCycles: false, maxFanOut: null }, new Set());
    assert.strictEqual(result.violations.length, 1);
    assert.strictEqual(result.violations[0].id, "forbid:pages/**:server/**:pages/home.js:server/db.js");
    assert.ok(result.violations[0].message.indexOf("pages/home.js") !== -1);
  });

  it("finds a cycle and reports it once, starting at the smallest file", function () {
    var g = graph(["a.js", "b.js", "c.js"],
      [["a.js", "b.js", "jsImport"], ["b.js", "c.js", "jsImport"], ["c.js", "a.js", "jsImport"]]);
    var result = rulesLib.evaluateRules(g, { forbid: [], noCycles: true, maxFanOut: null }, new Set());
    assert.strictEqual(result.violations.length, 1);
    assert.strictEqual(result.violations[0].rule, "cycle");
    assert.strictEqual(result.violations[0].id, "cycle:a.js|b.js|c.js");
  });

  it("does not treat a page+stylesheet pair as a cycle", function () {
    // styles + htmlToCss are links, not dependencies: every page and its
    // stylesheet reference each other, which used to read as a 2-cycle.
    var g = graph(["index.html", "style.css"],
      [["style.css", "index.html", "styles"], ["index.html", "style.css", "htmlToCss"]]);
    var result = rulesLib.evaluateRules(g, { forbid: [], noCycles: true, maxFanOut: null }, new Set());
    assert.strictEqual(result.violations.length, 0);
  });

  it("flags fan-out above the maximum", function () {
    var g = graph(["hub.js", "a.js", "b.js", "c.js"],
      [["hub.js", "a.js", "jsImport"], ["hub.js", "b.js", "jsImport"], ["hub.js", "c.js", "jsImport"]]);
    var result = rulesLib.evaluateRules(g, { forbid: [], noCycles: false, maxFanOut: 2 }, new Set());
    assert.strictEqual(result.violations.length, 1);
    assert.strictEqual(result.violations[0].id, "fanout:hub.js");
  });

  it("waives baselined violations and reports stale waivers", function () {
    var g = graph(["pages/home.js", "server/db.js"], [["pages/home.js", "server/db.js", "jsImport"]]);
    var rules = { forbid: [{ from: "pages/**", to: "server/**" }], noCycles: false, maxFanOut: null };
    var baseline = new Set(["forbid:pages/**:server/**:pages/home.js:server/db.js", "forbid:old:rule:gone.js:gone.js"]);
    var result = rulesLib.evaluateRules(g, rules, baseline);
    assert.strictEqual(result.violations.length, 0);
    assert.strictEqual(result.waived.length, 1);
    assert.deepStrictEqual(result.staleWaivers, ["forbid:old:rule:gone.js:gone.js"]);
  });

  it("writes SARIF with one result per unwaived violation", function () {
    var tmp = fs.mkdtempSync(path.join(os.tmpdir(), "wavi-sarif-"));
    var g = graph(["pages/home.js", "server/db.js"], [["pages/home.js", "server/db.js", "jsImport"]]);
    var result = rulesLib.evaluateRules(g, { forbid: [{ from: "pages/**", to: "server/**" }], noCycles: false, maxFanOut: null }, new Set());
    var sarifPath = path.join(tmp, "wavi.sarif");
    rulesLib.writeSarif(sarifPath, result, "rules.json");
    var sarif = JSON.parse(fs.readFileSync(sarifPath, "utf8"));
    assert.strictEqual(sarif.version, "2.1.0");
    assert.strictEqual(sarif.runs[0].results.length, 1);
    assert.strictEqual(sarif.runs[0].results[0].ruleId, "forbid");
    assert.strictEqual(sarif.runs[0].results[0].locations[0].physicalLocation.artifactLocation.uri, "pages/home.js");
    fs.rmSync(tmp, { recursive: true, force: true });
  });

  it("fails the CLI on a forbidden edge and passes once it is waived", function () {
    var tmp = fs.mkdtempSync(path.join(os.tmpdir(), "wavi-rules-cli-"));
    var site = path.join(tmp, "site");
    fs.mkdirSync(path.join(site, "pages"), { recursive: true });
    fs.mkdirSync(path.join(site, "server"), { recursive: true });
    fs.writeFileSync(path.join(site, "server", "db.js"), "export function query() { return 1; }\n");
    fs.writeFileSync(path.join(site, "pages", "home.js"), "import { query } from \"../server/db.js\";\nquery();\n");
    var rulesPath = path.join(tmp, "rules.json");
    fs.writeFileSync(rulesPath, JSON.stringify({ forbid: [{ from: "pages/**", to: "server/**" }] }));
    var out = path.join(tmp, "g.mmd");

    var failed = cp.spawnSync(process.execPath, [BIN, site, out, "--no-svg", "--no-cache", "--rules", rulesPath], { encoding: "utf8" });
    assert.strictEqual(failed.status, 1, failed.stdout + failed.stderr);
    assert.ok((failed.stdout + failed.stderr).indexOf("FAIL forbid:pages/**:server/**:pages/home.js:server/db.js") !== -1);

    var baselinePath = path.join(tmp, "baseline.json");
    fs.writeFileSync(baselinePath, JSON.stringify({ waived: ["forbid:pages/**:server/**:pages/home.js:server/db.js"] }));
    var waived = cp.spawnSync(process.execPath, [BIN, site, out, "--no-svg", "--no-cache", "--rules", rulesPath, "--baseline", baselinePath], { encoding: "utf8" });
    assert.strictEqual(waived.status, 0, waived.stdout + waived.stderr);
    assert.ok(waived.stdout.indexOf("no violations") !== -1);
    fs.rmSync(tmp, { recursive: true, force: true });
  });
});
