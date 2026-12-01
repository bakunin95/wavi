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
  // data.json is the class tree; relations.json is the flat edge list (keys are not stable across runs).
  var tree = JSON.parse(fs.readFileSync(path.join(outDir, "data.json"), "utf8"));
  var relations = JSON.parse(fs.readFileSync(path.join(outDir, "relations.json"), "utf8"));
  var label = {};
  var cls = [];
  function visit(folderNode) {
    folderNode.files.forEach(function (file) {
      if (file.key !== null) label[file.key] = file.path;
      var props = [];
      var meths = [];
      file.members.forEach(function (m) {
        label[m.key] = file.path + "::" + m.name;
        cls.push(label[m.key] + "|" + JSON.stringify(m.properties.slice().sort()) + "|" + JSON.stringify(m.methods.slice().sort()));
      });
      cls.push(file.path + "|" + JSON.stringify(props) + "|" + JSON.stringify(meths) + "|" + (file.fileType || ""));
    });
    folderNode.folders.forEach(visit);
  }
  visit(tree.root);
  var rels = relations.map(function (r) {
    return label[r.from] + " -> " + label[r.to] + " [" + r.relationship + "]";
  }).sort();
  return { relations: rels, classes: cls.sort() };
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
