"use strict";
// `wavi observe`: run an app with the span emitter preloaded, correlate the
// requests to the static route flows, report per-route health.
var assert = require("assert");
var cp = require("child_process");
var fs = require("fs");
var http = require("http");
var os = require("os");
var path = require("path");

var agg = require("../src/lib/observe/aggregate");

var BIN = path.resolve(__dirname, "..", "bin", "wavi");
var FIXTURE = path.join(__dirname, "fixtures", "observe-app");

function span(method, requestPath, status, durationMs) {
  var start = 1700000000000000000;
  return {
    traceId: "a".repeat(32),
    spanId: "b".repeat(16),
    name: method + " " + requestPath,
    kind: "SERVER",
    startTimeUnixNano: start,
    endTimeUnixNano: start + durationMs * 1e6,
    attributes: {
      "http.request.method": method,
      "url.path": requestPath,
      "http.response.status_code": status,
      "service.name": "observe-fixture"
    },
    status: { code: status >= 500 ? "ERROR" : "UNSET" }
  };
}

var FLOWS = [
  { method: "GET", fullPath: "/todos", handler: { name: "list", file: "server.js", line: 10, found: true }, confidence: "static" },
  { method: "GET", fullPath: "/todos/:id", handler: { name: "getOne", file: "server.js", line: 12, found: true }, confidence: "static" },
  { method: "GET", fullPath: "/boom", handler: { name: "boom", file: "server.js", line: 18, found: true }, confidence: "static" }
];

describe("observe", function () {
  it("matches a request to its flow by method + path pattern", function () {
    assert.strictEqual(agg.matchFlow("GET", "/todos/12", FLOWS).fullPath, "/todos/:id");
    assert.strictEqual(agg.matchFlow("GET", "/todos", FLOWS).fullPath, "/todos");
    assert.strictEqual(agg.matchFlow("POST", "/todos", FLOWS), null);
    assert.strictEqual(agg.matchFlow("GET", "/nope", FLOWS), null);
  });

  it("aggregates counts, error rate and percentiles per route", function () {
    var spans = [
      span("GET", "/todos", 200, 10),
      span("GET", "/todos", 200, 20),
      span("GET", "/todos/1", 200, 30),
      span("GET", "/boom", 500, 5),
      span("GET", "/nope", 404, 2)
    ];
    var report = agg.aggregate(spans, FLOWS);
    assert.strictEqual(report.total, 5);
    assert.strictEqual(report.unmatchedCount, 1);
    var todos = report.routes.find(function (r) { return r.path === "/todos"; });
    assert.strictEqual(todos.count, 2);
    assert.strictEqual(todos.errors, 0);
    assert.strictEqual(todos.avgMs, 15);
    assert.strictEqual(todos.p50Ms, 10);
    assert.strictEqual(todos.p95Ms, 20);
    assert.strictEqual(todos.slowestMs, 20);
    var boom = report.routes.find(function (r) { return r.path === "/boom"; });
    assert.strictEqual(boom.errors, 1);
    assert.strictEqual(boom.errorRate, 100);
    assert.strictEqual(boom.handler.name, "boom");
    var unmatched = report.routes.find(function (r) { return r.unmatched; });
    assert.strictEqual(unmatched.count, 1);
    assert.strictEqual(unmatched.handler, null);
  });

  it("rootSpans keeps one span per request, dropping steps and events", function () {
    var spans = [
      { kind: "SERVER", traceId: "a", spanId: "1" },
      { kind: "INTERNAL", parentSpanId: "1", traceId: "a", spanId: "2" },
      { kind: "INTERNAL", traceId: "b", spanId: "3", attributes: { "wavi.event": "unhandledRejection" } },
      { kind: "SERVER", traceId: "c", spanId: "4" }
    ];
    var roots = agg.rootSpans(spans);
    assert.strictEqual(roots.length, 2);
    assert.strictEqual(roots[0].spanId, "1");
    assert.strictEqual(roots[1].spanId, "4");
  });

  it("loads spans.jsonl and skips torn lines", function () {
    var tmp = fs.mkdtempSync(path.join(os.tmpdir(), "wavi-spans-"));
    var file = path.join(tmp, "spans.jsonl");
    fs.writeFileSync(file, JSON.stringify(span("GET", "/todos", 200, 10)) + "\n{not json\n\n" +
      JSON.stringify(span("GET", "/todos", 200, 12)) + "\n", "utf8");
    var spans = agg.loadSpans(file);
    assert.strictEqual(spans.length, 2);
    assert.strictEqual(agg.loadSpans(path.join(tmp, "missing.jsonl")).length, 0);
    fs.rmSync(tmp, { recursive: true, force: true });
  });

  it("formats a summary with the handler and the unmatched note", function () {
    var report = agg.aggregate([
      span("GET", "/todos", 200, 10),
      span("GET", "/nope", 404, 2)
    ], FLOWS);
    var text = agg.formatSummary(report, "observe-fixture");
    assert.ok(text.indexOf("2 requests observed for observe-fixture:") === 0);
    assert.ok(text.indexOf("GET /todos — 1 request, 0% errors") !== -1);
    assert.ok(text.indexOf("[list — server.js:10, static]") !== -1);
    assert.ok(text.indexOf("1 request matched no route") !== -1);
    assert.strictEqual(agg.formatSummary({ total: 0, routes: [], unmatchedCount: 0, unmatchedPaths: [] }, "x"),
      "No requests observed for x.");
  });

  it("CLI: observes the fixture app, correlates requests, writes traces", function () {
    this.timeout(60000);
    var tmp = fs.mkdtempSync(path.join(os.tmpdir(), "wavi-observe-test-"));
    var outDir = path.join(tmp, "out");
    var proc = cp.spawn(process.execPath, [BIN, "observe", FIXTURE, outDir, "--port", "0", "--no-cache"],
      { encoding: "utf8" });
    var stdout = "";
    var stderr = "";
    proc.stdout.on("data", function (d) { stdout += d; });
    proc.stderr.on("data", function (d) { stderr += d; });

    function waitForPort(deadline) {
      return new Promise(function (resolve, reject) {
        (function poll() {
          var m = /OBSERVE_FIXTURE_PORT=(\d+)/.exec(stdout);
          if (m) return resolve(Number(m[1]));
          if (Date.now() > deadline) return reject(new Error("fixture never printed a port. stdout: " + stdout + " stderr: " + stderr));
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
    return waitForPort(Date.now() + 30000).then(function (port) {
      return get(port, "/todos")
        .then(function () { return get(port, "/todos"); })
        .then(function () { return get(port, "/todos/1"); })
        .then(function () { return get(port, "/boom"); })
        .then(function () { return get(port, "/nope"); });
    }).then(function () {
      proc.kill("SIGINT");
      return new Promise(function (resolve, reject) {
        var done = false;
        proc.on("exit", function (code) { done = true; resolve(code); });
        setTimeout(function () {
          if (!done) { proc.kill("SIGKILL"); reject(new Error("wavi observe did not exit after SIGINT")); }
        }, 10000);
      });
    }).then(function (code) {
      assert.strictEqual(code, 0, "exit code was " + code + ". stdout: " + stdout + " stderr: " + stderr);
      assert.ok(stdout.indexOf("GET /todos — 2 requests, 0% errors") !== -1, "summary missing /todos: " + stdout);
      assert.ok(stdout.indexOf("GET /todos/:id — 1 request") !== -1, "summary missing /todos/:id: " + stdout);
      assert.ok(stdout.indexOf("GET /boom — 1 request, 100% errors") !== -1, "summary missing /boom: " + stdout);
      assert.ok(stdout.indexOf("matched no route") !== -1, "summary missing unmatched note: " + stdout);
      var traces = JSON.parse(fs.readFileSync(path.join(outDir, "traces.json"), "utf8"));
      assert.strictEqual(traces.length, 5);
      assert.ok(traces.every(function (s) { return s.traceId && s.spanId && s.attributes["service.name"] === "observe-fixture"; }));
      assert.ok(fs.existsSync(path.join(outDir, "OBSERVE.md")), "OBSERVE.md missing");
      assert.ok(fs.existsSync(path.join(outDir, "SYSTEM.md")), "SYSTEM.md missing — the static map should land next to the traces");
      fs.rmSync(tmp, { recursive: true, force: true });
    });
  });

  it("CLI: accepts a relative app folder path", function () {
    // Regression: the child spawns with cwd=app folder, so a relative entry
    // path used to resolve against the app folder itself and double up
    // (…/app/test/fixtures/…/server.js), and the app never started.
    this.timeout(60000);
    var tmp = fs.mkdtempSync(path.join(os.tmpdir(), "wavi-observe-rel-"));
    var outDir = path.join(tmp, "out");
    var relFixture = path.relative(process.cwd(), FIXTURE);
    var proc = cp.spawn(process.execPath, [BIN, "observe", relFixture, outDir, "--port", "0", "--no-cache"],
      { encoding: "utf8", cwd: process.cwd() });
    var stdout = "";
    var stderr = "";
    proc.stdout.on("data", function (d) { stdout += d; });
    proc.stderr.on("data", function (d) { stderr += d; });
    function waitForPort(deadline) {
      return new Promise(function (resolve, reject) {
        (function poll() {
          var m = /OBSERVE_FIXTURE_PORT=(\d+)/.exec(stdout);
          if (m) return resolve(Number(m[1]));
          if (Date.now() > deadline) return reject(new Error("fixture never printed a port. stdout: " + stdout + " stderr: " + stderr));
          setTimeout(poll, 200);
        })();
      });
    }
    return waitForPort(Date.now() + 30000).then(function (port) {
      return new Promise(function (resolve, reject) {
        http.get({ host: "127.0.0.1", port: port, path: "/todos" }, function (res) {
          res.resume();
          res.on("end", resolve);
        }).on("error", reject);
      });
    }).then(function () {
      proc.kill("SIGINT");
      return new Promise(function (resolve, reject) {
        var done = false;
        proc.on("exit", function (code) { done = true; resolve(code); });
        setTimeout(function () {
          if (!done) { proc.kill("SIGKILL"); reject(new Error("wavi observe did not exit after SIGINT")); }
        }, 10000);
      });
    }).then(function (code) {
      assert.strictEqual(code, 0, "exit code was " + code + ". stdout: " + stdout + " stderr: " + stderr);
      var traces = JSON.parse(fs.readFileSync(path.join(outDir, "traces.json"), "utf8"));
      assert.strictEqual(traces.length, 1);
      fs.rmSync(tmp, { recursive: true, force: true });
    });
  });
});
