"use strict";
// `wavi observe` must also capture requests when the handler is attached
// after createServer: createServer().on("request", handler) (tinyhttp does
// this). The createServer patch never sees that handler, so without the
// Server.prototype.on patch no spans are emitted at all. And a response
// whose stream never completes (a session store hanging inside res.end)
// never fires "finish", so the root span must also come from "close".
var assert = require("assert");
var cp = require("child_process");
var fs = require("fs");
var http = require("http");
var os = require("os");
var path = require("path");

var SETUP = path.resolve(__dirname, "..", "src", "lib", "observe", "setup.cjs");

function waitForPort(stdoutBox, deadline) {
  return new Promise(function (resolve, reject) {
    (function poll() {
      var m = /PORT=(\d+)/.exec(stdoutBox.text);
      if (m) return resolve(Number(m[1]));
      if (Date.now() > deadline) return reject(new Error("server never printed a port. stdout: " + stdoutBox.text));
      setTimeout(poll, 200);
    })();
  });
}

function stopProc(proc) {
  proc.kill("SIGINT");
  return new Promise(function (resolve) {
    var done = false;
    proc.on("exit", function () { done = true; resolve(); });
    setTimeout(function () { if (!done) { proc.kill("SIGKILL"); resolve(); } }, 10000);
  });
}

function readSpans(spansFile) {
  assert.ok(fs.existsSync(spansFile), "spans.jsonl missing");
  return fs.readFileSync(spansFile, "utf8").split(/\r?\n/).filter(Boolean).map(function (l) { return JSON.parse(l); });
}

describe("observe server.on request handler", function () {
  it("emits a root span when the handler is attached via .on('request')", function () {
    this.timeout(60000);
    var tmp = fs.mkdtempSync(path.join(os.tmpdir(), "wavi-on-test-"));
    var serverFile = path.join(tmp, "server.js");
    fs.writeFileSync(serverFile, [
      "\"use strict\";",
      "var http = require(\"http\");",
      "var server = http.createServer();",
      "server.on(\"request\", function (req, res) { res.end(\"hi\"); });",
      "server.listen(0, function () { console.log(\"PORT=\" + server.address().port); });",
      ""
    ].join("\n"), "utf8");
    var spansFile = path.join(tmp, "spans.jsonl");
    var proc = cp.spawn(process.execPath, ["--require", SETUP, serverFile], {
      env: Object.assign({}, process.env, {
        WAVI_SPANS_FILE: spansFile,
        WAVI_SERVICE_NAME: "on-handler-fixture",
        PORT: "0"
      })
    });
    var stdoutBox = { text: "" };
    proc.stdout.on("data", function (d) { stdoutBox.text += d; });
    proc.stderr.on("data", function () {});

    function get(port) {
      return new Promise(function (resolve, reject) {
        http.get({ host: "127.0.0.1", port: port, path: "/hello" }, function (res) {
          res.resume();
          res.on("end", resolve);
        }).on("error", reject);
      });
    }
    return waitForPort(stdoutBox, Date.now() + 30000)
      .then(function (port) { return get(port); })
      .then(function () { return stopProc(proc); })
      .then(function () {
        var spans = readSpans(spansFile);
        var root = spans.find(function (s) { return s.kind === "SERVER" && s.attributes["url.path"] === "/hello"; });
        assert.ok(root, "root span for /hello (spans: " + JSON.stringify(spans.map(function (s) { return [s.kind, s.name]; })) + ")");
        fs.rmSync(tmp, { recursive: true, force: true });
      });
  });

  it("emits a root span flagged incomplete when the response never finishes", function () {
    this.timeout(60000);
    var tmp = fs.mkdtempSync(path.join(os.tmpdir(), "wavi-hang-test-"));
    var serverFile = path.join(tmp, "server.js");
    fs.writeFileSync(serverFile, [
      "\"use strict\";",
      "var http = require(\"http\");",
      // Writes a partial body and never ends the response, like a session
      // store hanging inside res.end: the client gets bytes, "finish" never
      // fires, and only "close" (on abort) can record the request.
      "var server = http.createServer(function (req, res) { res.write(\"partial\"); });",
      "server.listen(0, function () { console.log(\"PORT=\" + server.address().port); });",
      ""
    ].join("\n"), "utf8");
    var spansFile = path.join(tmp, "spans.jsonl");
    var proc = cp.spawn(process.execPath, ["--require", SETUP, serverFile], {
      env: Object.assign({}, process.env, {
        WAVI_SPANS_FILE: spansFile,
        WAVI_SERVICE_NAME: "hang-fixture",
        PORT: "0"
      })
    });
    var stdoutBox = { text: "" };
    proc.stdout.on("data", function (d) { stdoutBox.text += d; });
    proc.stderr.on("data", function () {});

    function getAndAbort(port) {
      return new Promise(function (resolve) {
        var req = http.get({ host: "127.0.0.1", port: port, path: "/hang" }, function (res) {
          res.once("data", function () { req.destroy(); resolve(); });
        });
        req.on("error", function () { resolve(); });
        setTimeout(function () { try { req.destroy(); } catch (e) {} resolve(); }, 5000);
      });
    }
    return waitForPort(stdoutBox, Date.now() + 30000)
      .then(function (port) { return getAndAbort(port); })
      .then(function () { return new Promise(function (r) { setTimeout(r, 500); }); })
      .then(function () { return stopProc(proc); })
      .then(function () {
        var spans = readSpans(spansFile);
        var root = spans.find(function (s) { return s.kind === "SERVER" && s.attributes["url.path"] === "/hang"; });
        assert.ok(root, "root span for /hang (spans: " + JSON.stringify(spans.map(function (s) { return [s.kind, s.name]; })) + ")");
        assert.strictEqual(root.attributes["wavi.response.incomplete"], true, "hanging response must be flagged incomplete");
        fs.rmSync(tmp, { recursive: true, force: true });
      });
  });

  it("flushes the in-flight span when the app dies by process.exit", function () {
    this.timeout(60000);
    var tmp = fs.mkdtempSync(path.join(os.tmpdir(), "wavi-exit-test-"));
    var serverFile = path.join(tmp, "server.js");
    fs.writeFileSync(serverFile, [
      "\"use strict\";",
      "var http = require(\"http\");",
      // Takes a request, never ends it, then dies by process.exit mid-flight
      // (like mongoose killing hackathon-starter): no signal, no "close"
      // yet — only the process.exit wrapper can save the span.
      "var server = http.createServer(function (req, res) {",
      "  res.write(\"partial\");",
      "  setTimeout(function () { process.exit(1); }, 300);",
      "});",
      "server.listen(0, function () { console.log(\"PORT=\" + server.address().port); });",
      ""
    ].join("\n"), "utf8");
    var spansFile = path.join(tmp, "spans.jsonl");
    var proc = cp.spawn(process.execPath, ["--require", SETUP, serverFile], {
      env: Object.assign({}, process.env, {
        WAVI_SPANS_FILE: spansFile,
        WAVI_SERVICE_NAME: "exit-fixture",
        PORT: "0"
      })
    });
    var stdoutBox = { text: "" };
    proc.stdout.on("data", function (d) { stdoutBox.text += d; });
    proc.stderr.on("data", function () {});

    function get(port) {
      return new Promise(function (resolve) {
        var req = http.get({ host: "127.0.0.1", port: port, path: "/dying" }, function (res) {
          res.resume();
          res.on("end", resolve);
        });
        req.on("error", function () { resolve(); });
        setTimeout(function () { try { req.destroy(); } catch (e) {} resolve(); }, 5000);
      });
    }
    var exitCode = null;
    proc.on("exit", function (code) { exitCode = code; });
    return waitForPort(stdoutBox, Date.now() + 30000)
      .then(function (port) { return get(port); })
      .then(function () {
        return new Promise(function (resolve) {
          var start = Date.now();
          (function poll() {
            if (exitCode !== null || Date.now() - start > 10000) return resolve();
            setTimeout(poll, 200);
          })();
        });
      })
      .then(function () {
        assert.strictEqual(exitCode, 1, "fixture should have exited 1");
        var spans = readSpans(spansFile);
        var root = spans.find(function (s) { return s.kind === "SERVER" && s.attributes["url.path"] === "/dying"; });
        assert.ok(root, "root span for /dying (spans: " + JSON.stringify(spans.map(function (s) { return [s.kind, s.name]; })) + ")");
        assert.strictEqual(root.attributes["wavi.response.incomplete"], true, "dying mid-flight must be flagged incomplete");
        fs.rmSync(tmp, { recursive: true, force: true });
      });
  });
});
