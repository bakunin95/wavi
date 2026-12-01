"use strict";
var assert = require("assert");
var fs = require("fs");
var os = require("os");
var path = require("path");

var mediator = require("../src/lib/analyzerMediator");

var FIXTURE = path.resolve(__dirname, "..", "es5", "example", "website_example");
var EXTS = ["js", "ts", "tsx", "html", "css"];

function opts(useCache) {
  return {
    useCache: useCache,
    extensions: EXTS,
    writeJson: true,
    writeJsonIndex: false,
    writeRecommendations: false,
    progress: false
  };
}

function norm(s) {
  return String(s).split("\\").join("/").toLowerCase();
}

function copyFixture(base, name) {
  var dest = path.join(base, name);
  fs.cpSync(FIXTURE, dest, { recursive: true });
  fs.rmSync(path.join(dest, ".wavi"), { recursive: true, force: true });
  return dest;
}

function run(useCache, folder, outDir) {
  fs.mkdirSync(outDir, { recursive: true });
  return mediator.analyze(opts(useCache), folder, path.join(outDir, "g.mmd"));
}

/** Semantic signature, independent of ids and of the website folder location. */
function signature(outDir, folder) {
  var root = norm(folder);
  var classes = JSON.parse(fs.readFileSync(path.join(outDir, "data.json"), "utf8"));
  var relations = JSON.parse(fs.readFileSync(path.join(outDir, "relations.json"), "utf8"));
  var names = {};
  var strip = function (n) {
    return norm(n).split(root).join("<root>");
  };
  classes.forEach(function (c) {
    names[c.key] = strip(c.name);
  });
  var rels = relations.map(function (r) {
    return names[r.from] + " -> " + names[r.to] + " [" + r.relationship + "]";
  }).sort();
  var cls = classes.map(function (c) {
    var props = (c.properties || []).map(strip).sort();
    var meths = (c.methods || []).map(strip).sort();
    return strip(c.name) + "|" + JSON.stringify(props) + "|" + JSON.stringify(meths);
  }).sort();
  return { relations: rels, classes: cls };
}

describe("analyzer cache", function () {
  this.timeout(60000);
  var tmp;

  before(function () {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), "wavi-cache-test-"));
  });

  after(function () {
    fs.rmSync(tmp, { recursive: true, force: true });
  });

  describe("unchanged folder", function () {
    var ref, cached, coldResult;
    var cold, warm, nocache, siteC, siteN;

    before(function () {
      siteC = copyFixture(tmp, "siteC");
      siteN = copyFixture(tmp, "siteN");
      cold = path.join(tmp, "cold");
      warm = path.join(tmp, "warm");
      nocache = path.join(tmp, "nocache");
      return run(false, siteN, nocache).then(function () {
        return run(true, siteC, cold);
      }).then(function (r) {
        coldResult = r;
        return run(true, siteC, warm);
      });
    });

    it("cold cached run equals no-cache run", function () {
      assert.deepStrictEqual(signature(cold, siteC), signature(nocache, siteN));
    });

    it("warm run equals no-cache run and keeps relations", function () {
      var w = signature(warm, siteC);
      assert.ok(w.relations.length > 0, "warm run has no relations");
      assert.deepStrictEqual(w, signature(nocache, siteN));
    });

    it("analyze resolves true on success", function () {
      assert.strictEqual(coldResult, true);
    });
  });

  describe("changed folder", function () {
    var changed, nocache, siteC, siteN;

    before(function () {
      siteC = copyFixture(tmp, "chgC");
      siteN = copyFixture(tmp, "chgN");
      changed = path.join(tmp, "changed");
      nocache = path.join(tmp, "nocache2");
      return run(true, siteC, path.join(tmp, "changed-prime")).then(function () {
        fs.appendFileSync(path.join(siteC, "a.html"), "\n<!-- changed -->\n");
        fs.appendFileSync(path.join(siteN, "a.html"), "\n<!-- changed -->\n");
        return run(true, siteC, changed);
      }).then(function () {
        return run(false, siteN, nocache);
      });
    });

    it("cached run after a change equals fresh no-cache run", function () {
      assert.deepStrictEqual(signature(changed, siteC), signature(nocache, siteN));
    });
  });
});
