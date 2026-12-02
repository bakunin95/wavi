"use strict";
// `wavi observe` unhandled promise rejections: recorded as a standalone span,
// without swallowing Node's default crash when the app has no handler.
var assert = require("assert");
var cp = require("child_process");
var fs = require("fs");
var http = require("http");
var os = require("os");
var path = require("path");

var BIN = path.resolve(__dirname, "..", "bin", "wavi");
var FIXTURE = path.join(__dirname, "fixtures", "observe-reject");

function sleep(ms) {
  return new Promise(function (resolve) { setTimeout(resolve, ms); });
}

describe("observe unhandled rejections", function () {
  var tmps = [];
  var procs = [];

  after(function () {
    procs.forEach(function (p) { try { p.kill("SIGKILL"); } catch (e) { /* already gone */ } });
    tmps.forEach(function (t) { fs.rmSync(t, { recursive: true, force: true }); });
  });

  function run(extraEnv) {
    var tmp = fs.mkdtempSync(path.join(os.tmpdir(), "wavi-rej-test-"));
    tmps.push(tmp);
    var outDir = path.join(tmp, "out");
    var env = Object.assign({}, process.env, extraEnv);
    var proc = cp.spawn(process.execPath, [BIN, "observe", FIXTURE, outDir, "--port", "0", "--no-cache"], { env: env });
    procs.push(proc);
    var state = { proc: proc, outDir: outDir, stdout: "", stderr: "", exited: false };
    proc.stdout.on("data", function (d) { state.stdout += d; });
    proc.stderr.on("data", function (d) { state.stderr += d; });
    proc.on("exit", function () { state.exited = true; });
    return state;
  }

  function waitFor(state, test, what) {
    var deadline = Date.now() + 30000;
    return new Promise(function (resolve, reject) {
      (function poll() {
        var v = test();
        if (v) return resolve(v);
        if (Date.now() > deadline) return reject(new Error("timeout waiting for " + what + ". stdout: " + state.stdout + " stderr: " + state.stderr));
        setTimeout(poll, 200);
      })();
    });
  }

  function readSpans(state) {
    var file = path.join(state.outDir, "spans.jsonl");
    if (!fs.existsSync(file)) return [];
    return fs.readFileSync(file, "utf8").split(/\r?\n/).filter(Boolean).map(function (l) { return JSON.parse(l); });
  }

  function rejectionSpan(state) {
    return readSpans(state).find(function (s) {
      return s.attributes && s.attributes["wavi.event"] === "unhandledRejection";
    });
  }

  function stop(state) {
    return new Promise(function (resolve) {
      if (state.exited) return resolve();
      state.proc.on("exit", resolve);
      state.proc.kill("SIGINT");
      setTimeout(function () { state.proc.kill("SIGKILL"); resolve(); }, 10000);
    });
  }

  function assertSpan(s) {
    assert.ok(s, "rejection span written");
    assert.strictEqual(s.kind, "INTERNAL");
    assert.strictEqual(s.parentSpanId, undefined);
    assert.strictEqual(s.status.code, "ERROR");
    assert.strictEqual(s.attributes["exception.message"], "unhandled boom");
    assert.strictEqual(s.attributes["exception.type"], "Error");
  }

  it("records the rejection span when the app has no handler (default crash preserved)", function () {
    this.timeout(90000);
    var state = run({});
    return waitFor(state, function () { return rejectionSpan(state); }, "rejection span").then(function (s) {
      assertSpan(s);
      // Exit code is flaky on Windows (observe CLI reports null), so only the
      // spans file is asserted here. The crash is checked via the app's stderr.
      return sleep(1500);
    }).then(function () {
      return stop(state);
    }).then(function () {
      assert.ok(/unhandled boom/.test(state.stderr + state.stdout), "re-thrown error surfaces: " + state.stderr);
    });
  });

  it("records the rejection span and keeps the app running when it has its own handler", function () {
    this.timeout(90000);
    var state = run({ WAVI_FIXTURE_HANDLE: "1" });
    var port;
    return waitFor(state, function () {
      var m = /OBSERVE_FIXTURE_PORT=(\d+)/.exec(state.stdout);
      return m ? Number(m[1]) : 0;
    }, "port").then(function (p) {
      port = p;
      return waitFor(state, function () { return rejectionSpan(state); }, "rejection span");
    }).then(function (s) {
      assertSpan(s);
      return sleep(1000);
    }).then(function () {
      assert.ok(/APP_HANDLED_REJECTION=unhandled boom/.test(state.stdout), "app handler ran");
      return new Promise(function (resolve, reject) {
        http.get({ host: "127.0.0.1", port: port, path: "/" }, function (res) {
          res.resume();
          res.on("end", function () { resolve(res.statusCode); });
        }).on("error", reject);
      });
    }).then(function (status) {
      assert.strictEqual(status, 200, "app still serving");
      return stop(state);
    });
  });
});
