"use strict";

var assert = require("assert");
var cp = require("child_process");
var fs = require("fs");
var http = require("http");
var path = require("path");

var ROOT = path.resolve(__dirname, "..");
var APP = path.join(ROOT, "test", "fixtures", "observe-app");
var OUT = path.join(APP, "wavi-observe");

function requestJson(port, method, url, body) {
  return new Promise(function (resolve, reject) {
    var payload = body ? JSON.stringify(body) : null;
    var req = http.request(
      {
        host: "127.0.0.1",
        port: port,
        path: url,
        method: method,
        headers: payload
          ? { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(payload) }
          : {}
      },
      function (res) {
        var chunks = [];
        res.on("data", function (c) { chunks.push(c); });
        res.on("end", function () {
          var text = Buffer.concat(chunks).toString("utf8");
          try {
            resolve({ status: res.statusCode, body: JSON.parse(text), text: text });
          } catch (e) {
            resolve({ status: res.statusCode, body: null, text: text });
          }
        });
      }
    );
    req.on("error", reject);
    if (payload) req.write(payload);
    req.end();
  });
}

function sleep(ms) {
  return new Promise(function (r) { setTimeout(r, ms); });
}

describe("dashboard trace endpoints", function () {
  this.timeout(120000);
  var server = null;
  var port = 34599;
  var appPort = null;
  var traces = null;

  function status() {
    return requestJson(port, "GET", "/api/observe/status").then(function (r) { return r.body; });
  }

  function waitFor(check, label) {
    var deadline = Date.now() + 60000;
    function loop() {
      return status().then(function (s) {
        var v = check(s);
        if (v) return v;
        if (Date.now() > deadline) throw new Error("timeout waiting for " + label);
        return sleep(300).then(loop);
      });
    }
    return loop();
  }

  function source(file, line) {
    var q = "/api/observe/source?file=" + encodeURIComponent(file) + (line === undefined ? "" : "&line=" + line);
    return requestJson(port, "GET", q);
  }

  before(function (done) {
    server = cp.spawn(process.execPath, [path.join(ROOT, "dashboard", "server.js")], {
      cwd: ROOT,
      env: Object.assign({}, process.env, { PORT: String(port) })
    });
    var started = false;
    var timer = setTimeout(function () {
      done(new Error("dashboard server did not start in time"));
    }, 15000);
    server.stdout.on("data", function (chunk) {
      if (!started && String(chunk).indexOf("Wavi dashboard at") !== -1) {
        started = true;
        clearTimeout(timer);
        done();
      }
    });
    server.stderr.on("data", function () {});
    server.on("error", function (err) {
      if (!started) {
        clearTimeout(timer);
        done(err);
      }
    });
  });

  after(function () {
    if (server) server.kill();
    try { fs.rmSync(OUT, { recursive: true, force: true }); } catch (e) { /* ignore */ }
  });

  it("returns empty results and 404s with no run", function () {
    return requestJson(port, "GET", "/api/observe/traces").then(function (r) {
      assert.strictEqual(r.status, 200);
      assert.deepStrictEqual(r.body, { traces: [] });
      return requestJson(port, "GET", "/api/observe/traces/nope");
    }).then(function (r) {
      assert.strictEqual(r.status, 404);
      return source(path.join(APP, "package.json"), 1);
    }).then(function (r) {
      assert.strictEqual(r.status, 404);
    });
  });

  it("starts a run and captures traces", function () {
    return requestJson(port, "POST", "/api/observe/start", { folder: APP })
      .then(function (r) {
        assert.strictEqual(r.status, 202);
        return waitFor(function (s) {
          for (var i = 0; i < s.log.length; i++) {
            var m = /OBSERVE_FIXTURE_PORT=(\d+)/.exec(s.log[i]);
            if (m) return Number(m[1]);
          }
          return null;
        }, "fixture port line");
      })
      .then(function (p) {
        appPort = p;
        return requestJson(appPort, "GET", "/todos");
      })
      .then(function () { return requestJson(appPort, "GET", "/boom"); })
      .then(function () {
        return waitFor(function (s) {
          if (!s.report) return null;
          var todos = s.report.routes.filter(function (r) { return r.path === "/todos" && r.count >= 1; });
          var boom = s.report.routes.filter(function (r) { return r.path === "/boom" && r.errors >= 1; });
          return todos.length && boom.length ? s : null;
        }, "routes in report");
      });
  });

  it("lists traces", function () {
    return requestJson(port, "GET", "/api/observe/traces").then(function (r) {
      assert.strictEqual(r.status, 200);
      traces = r.body.traces;
      assert.ok(traces.length >= 2);
      for (var i = 1; i < traces.length; i++) assert.ok(traces[i - 1].startMs >= traces[i].startMs);
      var boom = traces.filter(function (t) { return t.path === "/boom"; })[0];
      var todos = traces.filter(function (t) { return t.path === "/todos"; })[0];
      assert.ok(boom && todos);
      assert.strictEqual(boom.error, true);
      assert.strictEqual(boom.status, 500);
      return requestJson(port, "GET", "/api/observe/traces/" + todos.traceId).then(function (d) {
        var hasSteps = d.body.spans.some(function (s) { return s.kind_step && s.kind_step !== "request"; });
        if (hasSteps) assert.ok(todos.handler !== null, "handler expected when step spans exist");
        else console.log("      (no wavi.step.kind spans: handler assertion skipped)");
      });
    }).then(function () {
      return requestJson(port, "GET", "/api/observe/traces?limit=1");
    }).then(function (r) {
      assert.strictEqual(r.body.traces.length, 1);
    });
  });

  it("returns trace detail", function () {
    var todos = traces.filter(function (t) { return t.path === "/todos"; })[0];
    return requestJson(port, "GET", "/api/observe/traces/" + todos.traceId).then(function (r) {
      assert.strictEqual(r.status, 200);
      var spans = r.body.spans;
      var ids = {};
      spans.forEach(function (s) { ids[s.spanId] = true; });
      var roots = spans.filter(function (s) { return s.depth === 0; });
      assert.strictEqual(roots.length, 1);
      assert.strictEqual(roots[0].parentSpanId, null);
      assert.strictEqual(roots[0].kind_step, "request");
      spans.forEach(function (s) {
        if (s.depth !== 0) assert.ok(ids[s.parentSpanId], "parent must exist");
      });
      for (var i = 1; i < spans.length; i++) assert.ok(spans[i - 1].startMs <= spans[i].startMs);
      return requestJson(port, "GET", "/api/observe/traces/doesnotexist");
    }).then(function (r) {
      assert.strictEqual(r.status, 404);
    });
  });

  it("serves source only inside the project", function () {
    var inside = path.join(APP, "package.json");
    return source(inside, 1).then(function (r) {
      assert.strictEqual(r.status, 200);
      assert.ok(r.body.lines.length > 0);
      assert.strictEqual(r.body.lines[0].n, 1);
      assert.strictEqual(r.body.lines[0].highlight, true);
      return source(path.join(ROOT, "package.json"), 1);
    }).then(function (r) {
      assert.strictEqual(r.status, 403);
      return source(APP + path.sep + ".." + path.sep + ".." + path.sep + ".." + path.sep + "package.json", 1);
    }).then(function (r) {
      assert.strictEqual(r.status, 403);
      return source(APP + "-evil" + path.sep + "x.js", 1);
    }).then(function (r) {
      assert.strictEqual(r.status, 403);
      return source(inside);
    }).then(function (r) {
      assert.strictEqual(r.status, 400);
      return source(path.join(APP, "no-such-file.js"), 1);
    }).then(function (r) {
      assert.strictEqual(r.status, 404);
    });
  });

  it("stops the run", function () {
    return requestJson(port, "POST", "/api/observe/stop").then(function (r) {
      assert.strictEqual(r.status, 202);
      return waitFor(function (s) { return s.state === "stopped" ? s : null; }, "stopped");
    });
  });
});
