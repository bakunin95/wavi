"use strict";

var assert = require("assert");
var cp = require("child_process");
var fs = require("fs");
var http = require("http");
var path = require("path");

var ROOT = path.resolve(__dirname, "..");
var APP = path.join(ROOT, "test", "fixtures", "observe-app");
var APP2 = path.join(ROOT, "test", "fixtures");
var STORE = path.join(ROOT, "out", "dashboard", "projects.json");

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

describe("dashboard saved projects", function () {
  this.timeout(30000);
  var server = null;
  var port = 34599;
  var backup = null;
  var first = null;

  function call(method, url, body) {
    return requestJson(port, method, url, body);
  }

  before(function (done) {
    if (fs.existsSync(STORE)) {
      backup = fs.readFileSync(STORE);
      fs.unlinkSync(STORE);
    }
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
    if (backup !== null) {
      fs.mkdirSync(path.dirname(STORE), { recursive: true });
      fs.writeFileSync(STORE, backup);
    } else if (fs.existsSync(STORE)) {
      fs.unlinkSync(STORE);
    }
  });

  it("starts with an empty list", function () {
    return call("GET", "/api/projects").then(function (r) {
      assert.strictEqual(r.status, 200);
      assert.deepStrictEqual(r.body, { projects: [] });
    });
  });

  it("creates a project with a default name", function () {
    return call("POST", "/api/projects", { path: APP }).then(function (r) {
      assert.strictEqual(r.status, 201);
      assert.strictEqual(r.body.name, "observe-app");
      assert.strictEqual(r.body.path, path.resolve(APP));
      assert.strictEqual(r.body.port, null);
      assert.ok(r.body.id);
      assert.ok(r.body.createdAt && r.body.updatedAt);
      first = r.body;
    });
  });

  it("persists to disk after create", function () {
    var data = JSON.parse(fs.readFileSync(STORE, "utf8"));
    assert.strictEqual(data.projects.length, 1);
    assert.strictEqual(data.projects[0].id, first.id);
  });

  it("rejects a missing path", function () {
    return call("POST", "/api/projects", { path: path.join(ROOT, "no-such-dir-xyz") }).then(function (r) {
      assert.strictEqual(r.status, 400);
      assert.ok(r.body.error);
    });
  });

  it("rejects a file path", function () {
    return call("POST", "/api/projects", { path: path.join(APP, "package.json") }).then(function (r) {
      assert.strictEqual(r.status, 400);
    });
  });

  it("rejects a duplicate path", function () {
    return call("POST", "/api/projects", { path: APP }).then(function (r) {
      assert.strictEqual(r.status, 409);
    });
  });

  it("rejects invalid ports", function () {
    var bad = [0, 70000, "abc"];
    return bad.reduce(function (p, v) {
      return p.then(function () {
        return call("POST", "/api/projects", { path: APP2, port: v }).then(function (r) {
          assert.strictEqual(r.status, 400, "port " + v);
        });
      });
    }, Promise.resolve());
  });

  it("updates name and port, and clears port with null", function () {
    return call("PUT", "/api/projects/" + first.id, { name: "  Zeta  ", port: 4000 })
      .then(function (r) {
        assert.strictEqual(r.status, 200);
        assert.strictEqual(r.body.name, "Zeta");
        assert.strictEqual(r.body.port, 4000);
        return call("PUT", "/api/projects/" + first.id, { port: null });
      })
      .then(function (r) {
        assert.strictEqual(r.status, 200);
        assert.strictEqual(r.body.port, null);
        assert.strictEqual(r.body.name, "Zeta");
      });
  });

  it("rejects a path owned by another project, sorts the list, and deletes", function () {
    var second;
    return call("POST", "/api/projects", { path: APP2, name: "alpha" })
      .then(function (r) {
        assert.strictEqual(r.status, 201);
        second = r.body;
        return call("PUT", "/api/projects/" + second.id, { path: APP });
      })
      .then(function (r) {
        assert.strictEqual(r.status, 409);
        return call("GET", "/api/projects");
      })
      .then(function (r) {
        assert.deepStrictEqual(r.body.projects.map(function (p) { return p.name; }), ["alpha", "Zeta"]);
        return call("DELETE", "/api/projects/" + second.id);
      })
      .then(function (r) {
        assert.strictEqual(r.status, 204);
        return call("DELETE", "/api/projects/" + second.id);
      })
      .then(function (r) {
        assert.strictEqual(r.status, 404);
        return call("PUT", "/api/projects/" + second.id, { name: "x" });
      })
      .then(function (r) {
        assert.strictEqual(r.status, 404);
      });
  });
});
