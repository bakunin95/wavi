"use strict";

var assert = require("assert");
var cp = require("child_process");
var fs = require("fs");
var http = require("http");
var path = require("path");

var ROOT = path.resolve(__dirname, "..");
var PUBLIC = path.join(ROOT, "dashboard", "public");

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
        res.on("data", function (c) {
          chunks.push(c);
        });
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

describe("dashboard offline assets", function () {
  it("index.html loads nothing from the network", function () {
    var html = fs.readFileSync(path.join(PUBLIC, "index.html"), "utf8");
    // No external script/link URL. (The data-URI favicon contains an
    // xmlns string, which is not a fetch — so match on src=/href=, not on
    // any http:// occurrence.)
    ["src=\"https://", "href=\"https://", "src=\"http://", "href=\"http://"].forEach(function (prefix) {
      assert.strictEqual(html.indexOf(prefix), -1, "index.html still references an external URL (" + prefix + ")");
    });
    ["fonts.googleapis.com", "cdn.jsdelivr.net", "unpkg.com"].forEach(function (host) {
      assert.strictEqual(html.indexOf(host), -1, "index.html still references " + host);
    });
    assert.ok(html.indexOf("vendor/mermaid.min.js") !== -1, "mermaid is not vendored");
    assert.ok(html.indexOf("vendor/marked.min.js") !== -1, "marked is not vendored");
    assert.ok(html.indexOf("vendor/vis-data.min.js") !== -1, "vis-data is not vendored");
    assert.ok(html.indexOf("vendor/vis-network.min.js") !== -1, "vis-network is not vendored");
    assert.ok(html.indexOf("Clusters") !== -1, "no Clusters tab in the dashboard");
  });

  it("vendor files exist, are non-trivial, and are the pinned versions", function () {
    var vendor = path.join(PUBLIC, "vendor");
    var files = {
      "mermaid.min.js": 1000000,
      "marked.min.js": 10000,
      "vis-data.min.js": 50000,
      "vis-network.min.js": 500000
    };
    Object.keys(files).forEach(function (name) {
      var p = path.join(vendor, name);
      assert.ok(fs.existsSync(p), name + " is missing from dashboard/public/vendor/");
      assert.ok(fs.statSync(p).size > files[name], name + " looks truncated");
    });
    assert.ok(
      fs.readFileSync(path.join(vendor, "vis-data.min.js"), "utf8").indexOf("@version 7.1.9") !== -1,
      "vis-data is not 7.1.9"
    );
    assert.ok(
      fs.readFileSync(path.join(vendor, "vis-network.min.js"), "utf8").indexOf("@version 9.1.2") !== -1,
      "vis-network is not 9.1.2"
    );
    var readme = fs.readFileSync(path.join(vendor, "README.md"), "utf8");
    ["mermaid.min.js", "marked.min.js", "vis-data.min.js", "vis-network.min.js"].forEach(function (name) {
      assert.ok(readme.indexOf(name) !== -1, "vendor/README.md does not document " + name);
    });
  });

  it("app.css uses the system font stack, not a webfont", function () {
    var css = fs.readFileSync(path.join(PUBLIC, "app.css"), "utf8");
    assert.strictEqual(css.indexOf("DM Sans"), -1, "app.css still references DM Sans");
    assert.ok(css.indexOf("system-ui") !== -1, "app.css has no system font stack");
  });
});

describe("dashboard clusters wiring", function () {
  this.timeout(30000);
  var server = null;
  var port = 34599;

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

  it("POST /api/analyze returns the clusters artifacts", function () {
    var folder = path.join(ROOT, "test", "fixtures", "system-map-shop", "src");
    return requestJson(port, "POST", "/api/analyze", { folderPath: folder }).then(function (res) {
      assert.strictEqual(res.status, 200, "analyze failed: " + JSON.stringify(res.body));
      assert.ok(res.body.ok, "analyze not ok: " + JSON.stringify(res.body));
      ["wavi-clusters.mmd", "wavi-clusters.md", "wavi-clusters.json"].forEach(function (name) {
        assert.ok(res.body.artifacts[name], "missing artifact " + name);
      });
      return requestJson(port, "GET", "/api/artifacts/wavi-clusters.json");
    }).then(function (res) {
      assert.strictEqual(res.status, 200, "clusters.json not served");
      assert.ok(res.body.clusters && res.body.clusters.length > 0, "clusters.json has no clusters");
      assert.ok(res.body.summary && res.body.summary.files > 0, "clusters.json has no summary");
      // The HTML viewer must be offline too: the dashboard embeds wavi.html
      // in an iframe, so a CDN import there would defeat the vendored page.
      var outDir = path.join(ROOT, "out", "dashboard");
      var vendorUmd = path.join(outDir, "mermaid.min.js");
      assert.ok(fs.existsSync(vendorUmd), "vendored mermaid UMD not written next to wavi.html");
      assert.ok(fs.statSync(vendorUmd).size > 1000000, "vendored mermaid UMD looks truncated");
      return requestJson(port, "GET", "/api/artifacts/wavi.html");
    }).then(function (res) {
      assert.strictEqual(res.status, 200, "wavi.html not served");
      assert.ok(res.text.indexOf('"./mermaid.min.js"') !== -1, "viewer does not load the vendored mermaid");
      assert.strictEqual(res.text.indexOf("cdn.jsdelivr.net"), -1, "viewer still imports mermaid from the CDN");
    });
  });

  it("GET / serves the dashboard with the Clusters tab", function () {
    return requestJson(port, "GET", "/").then(function (res) {
      assert.strictEqual(res.status, 200, "dashboard index not served");
      assert.ok(res.text.indexOf("panel-clusters") !== -1, "Clusters panel missing from served page");
      ["src=\"https://", "href=\"https://", "src=\"http://", "href=\"http://"].forEach(function (prefix) {
        assert.strictEqual(res.text.indexOf(prefix), -1, "served page still references an external URL (" + prefix + ")");
      });
    });
  });
});
