"use strict";
// `wavi observe` exception details: error spans carry exception.* and
// code.throw.* attributes.
var assert = require("assert");
var cp = require("child_process");
var fs = require("fs");
var http = require("http");
var os = require("os");
var path = require("path");

var BIN = path.resolve(__dirname, "..", "bin", "wavi");
var FIXTURE = path.join(__dirname, "fixtures", "observe-throw");

describe("observe exception spans", function () {
  var tmp;
  var proc;

  after(function () {
    try { if (proc) proc.kill("SIGKILL"); } catch (e) { /* already gone */ }
    if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
  });

  it("records exception type, message, stack and throw site on error spans", function () {
    this.timeout(90000);
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), "wavi-exc-test-"));
    var outDir = path.join(tmp, "out");
    proc = cp.spawn(process.execPath, [BIN, "observe", FIXTURE, outDir, "--port", "0", "--no-cache"]);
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

    var serverFile = path.join(FIXTURE, "server.js");
    var lines = fs.readFileSync(serverFile, "utf8").split(/\r?\n/);
    var throwLine = 0;
    for (var i = 0; i < lines.length; i++) if (lines[i].indexOf("throw new TypeError") !== -1) throwLine = i + 1;
    assert.ok(throwLine > 0, "throw line in fixture");

    return waitForPort(Date.now() + 30000).then(function (port) {
      return get(port, "/crash");
    }).then(stop).then(function () {
      var spansFile = path.join(outDir, "spans.jsonl");
      if (!fs.existsSync(spansFile)) throw new Error("spans.jsonl missing. stdout: " + stdout + " stderr: " + stderr);
      var spans = fs.readFileSync(spansFile, "utf8").split(/\r?\n/).filter(Boolean).map(function (l) { return JSON.parse(l); });
      var root = spans.find(function (s) { return s.kind === "SERVER" && s.attributes["url.path"] === "/crash"; });
      assert.ok(root, "root span for /crash");
      var errStep = spans.find(function (s) {
        return s.parentSpanId === root.spanId && s.attributes["wavi.step.kind"] === "error";
      });
      assert.ok(errStep, "error step span");

      [errStep, root].forEach(function (s) {
        assert.strictEqual(s.status.code, "ERROR");
        assert.strictEqual(s.attributes["exception.type"], "TypeError");
        assert.strictEqual(s.attributes["exception.message"], "bad order");
        assert.ok(/bad order/.test(s.attributes["exception.stacktrace"]));
        assert.ok(s.attributes["exception.stacktrace"].length <= 4000);
        assert.strictEqual(path.normalize(s.attributes["code.throw.filepath"]), path.normalize(serverFile));
        assert.strictEqual(s.attributes["code.throw.lineno"], throwLine);
      });
    });
  });
});
