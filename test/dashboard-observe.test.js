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

describe("dashboard observe endpoints", function () {
  this.timeout(120000);
  var server = null;
  var port = 34598;
  var appPort = null;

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
  });

  it("status is idle before any start", function () {
    return status().then(function (s) {
      assert.strictEqual(s.state, "idle");
      assert.strictEqual(s.report, null);
      assert.deepStrictEqual(s.log, []);
    });
  });

  it("start rejects a missing folder and a non-directory", function () {
    return requestJson(port, "POST", "/api/observe/start", { folder: path.join(ROOT, "no-such-dir-xyz") })
      .then(function (r) {
        assert.strictEqual(r.status, 400);
        return requestJson(port, "POST", "/api/observe/start", { folder: path.join(ROOT, "package.json") });
      })
      .then(function (r) {
        assert.strictEqual(r.status, 400);
        return requestJson(port, "POST", "/api/observe/start", {});
      })
      .then(function (r) {
        assert.strictEqual(r.status, 400);
      });
  });

  it("stop with nothing running is 409", function () {
    return requestJson(port, "POST", "/api/observe/stop").then(function (r) {
      assert.strictEqual(r.status, 409);
    });
  });

  it("observes a running app, rejects a second start, and stops cleanly", function () {
    return requestJson(port, "POST", "/api/observe/start", { folder: APP })
      .then(function (r) {
        assert.strictEqual(r.status, 202);
        assert.strictEqual(r.body.running, true);
        assert.strictEqual(r.body.port, null);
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
        return requestJson(port, "POST", "/api/observe/start", { folder: APP });
      })
      .then(function (r) {
        assert.strictEqual(r.status, 409);
        return requestJson(appPort, "GET", "/todos");
      })
      .then(function () {
        return requestJson(appPort, "GET", "/boom");
      })
      .then(function () {
        return waitFor(function (s) {
          if (!s.report) return null;
          var todos = s.report.routes.filter(function (r) { return r.path === "/todos" && r.count >= 1; });
          var boom = s.report.routes.filter(function (r) { return r.path === "/boom" && r.errors >= 1; });
          return todos.length && boom.length ? s : null;
        }, "routes in report");
      })
      .then(function (s) {
        assert.strictEqual(s.state, "running");
        return requestJson(port, "POST", "/api/observe/stop");
      })
      .then(function (r) {
        assert.strictEqual(r.status, 202);
        assert.strictEqual(r.body.stopping, true);
        return waitFor(function (s) { return s.state === "stopped" ? s : null; }, "stopped");
      })
      .then(function (s) {
        assert.ok(fs.existsSync(path.join(OUT, "traces.json")), "traces.json missing");
        assert.ok(fs.existsSync(path.join(OUT, "OBSERVE.md")), "OBSERVE.md missing");
        assert.ok(s.stoppedAt);
      });
  });
});
