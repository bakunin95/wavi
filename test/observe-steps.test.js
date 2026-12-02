"use strict";
// `wavi observe` step spans: one INTERNAL child span per Express layer that a
// request runs through, parented to the request's root SERVER span.
var assert = require("assert");
var cp = require("child_process");
var fs = require("fs");
var http = require("http");
var os = require("os");
var path = require("path");

var BIN = path.resolve(__dirname, "..", "bin", "wavi");
var FIXTURE = path.join(__dirname, "fixtures", "observe-app");

function lineOf(text) {
  var lines = fs.readFileSync(path.join(FIXTURE, "server.js"), "utf8").split(/\r?\n/);
  for (var i = 0; i < lines.length; i++) if (lines[i].indexOf(text) !== -1) return i + 1;
  throw new Error("not found in fixture: " + text);
}

describe("observe step spans", function () {
  it("records a child span per Express layer with its registration site", function () {
    this.timeout(90000);
    var tmp = fs.mkdtempSync(path.join(os.tmpdir(), "wavi-steps-test-"));
    var outDir = path.join(tmp, "out");
    var proc = cp.spawn(process.execPath, [BIN, "observe", FIXTURE, outDir, "--port", "0", "--no-cache"]);
    var stdout = "";
    var stderr = "";
    proc.stdout.on("data", function (d) { stdout += d; });
    proc.stderr.on("data", function (d) { stderr += d; });

    function waitForPort(deadline) {
      return new Promise(function (resolve, reject) {
        (function poll() {
          var m = /OBSERVE_FIXTURE_PORT=(\d+)/.exec(stdout);
          if (m) return resolve(Number(m[1]));
          if (Date.now() > deadline) return reject(new Error("no port. stdout: " + stdout + " stderr: " + stderr));
          setTimeout(poll, 200);
        })();
      });
    }
    function get(port, requestPath) {
      return new Promise(function (resolve, reject) {
        http.get({ host: "127.0.0.1", port: port, path: requestPath }, function (res) {
          res.resume();
          res.on("end", resolve);
        }).on("error", reject);
      });
    }
    function stop() {
      return new Promise(function (resolve) {
        var done = false;
        proc.on("exit", function () { done = true; resolve(); });
        proc.kill("SIGINT");
        setTimeout(function () { if (!done) { proc.kill("SIGKILL"); resolve(); } }, 10000);
      });
    }

    return waitForPort(Date.now() + 30000).then(function (port) {
      return get(port, "/todos").then(function () { return get(port, "/boom"); });
    }).then(stop).then(function () {
      var spansFile = path.join(outDir, "spans.jsonl");
      if (!fs.existsSync(spansFile)) throw new Error("spans.jsonl missing. stdout: " + stdout + " stderr: " + stderr);
      var spans = fs.readFileSync(spansFile, "utf8").split(/\r?\n/).filter(Boolean).map(function (l) { return JSON.parse(l); });

      function forPath(p) {
        var root = spans.find(function (s) { return s.kind === "SERVER" && s.attributes["url.path"] === p; });
        assert.ok(root, "root span for " + p);
        assert.strictEqual(root.parentSpanId, undefined);
        var kids = spans.filter(function (s) { return s.parentSpanId === root.spanId; });
        kids.forEach(function (k) {
          assert.strictEqual(k.traceId, root.traceId);
          assert.strictEqual(k.kind, "INTERNAL");
        });
        return { root: root, kids: kids };
      }

      var todos = forPath("/todos");
      var route = todos.kids.find(function (k) { return k.attributes["wavi.step.kind"] === "route"; });
      assert.ok(route, "route child span for /todos");
      assert.ok(/server\.js$/.test(route.attributes["code.filepath"]), route.attributes["code.filepath"]);
      assert.strictEqual(route.attributes["code.lineno"], lineOf("app.get(\"/todos\""));
      assert.strictEqual(route.attributes["service.name"], "observe-fixture");

      var boom = forPath("/boom");
      assert.strictEqual(boom.root.status.code, "ERROR");
      var handler = boom.kids.find(function (k) { return k.attributes["wavi.step.kind"] === "route"; });
      assert.ok(handler, "route child span for /boom");
      assert.strictEqual(handler.status.code, "UNSET");
      assert.strictEqual(handler.attributes["code.function"], "anonymous");

      fs.rmSync(tmp, { recursive: true, force: true });
    }, function (err) {
      proc.kill("SIGKILL");
      fs.rmSync(tmp, { recursive: true, force: true });
      throw err;
    });
  });
});
