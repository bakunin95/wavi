"use strict";
// Preload for `wavi observe`: patch node:http/https createServer so every
// request emits one OTel-shaped span (one JSON line) to WAVI_SPANS_FILE.
//
// Why a hand-rolled emitter instead of the OpenTelemetry SDK: the SDK +
// auto-instrumentations cost 189 packages / 69 MB (measured Dec 1, 2026),
// three times WAVI's whole slimmed install — making it a runtime dependency
// would undo the npm-publish work. So the emitter is minimal and
// dependency-free, but the spans it writes ARE OpenTelemetry-shaped
// (traceId/spanId, SERVER kind, http.request.method, url.path,
// http.response.status_code, service.name), so a real Collector/Tempo can
// consume traces.json later, and the SDK can replace this file in a later
// phase without changing the span format or the aggregator.
//
// What it does NOT do (yet): per-framework spans. This is one span per HTTP
// request at the server level — the route, handler and store steps come from
// the static system map, which is the whole point of the join: runtime says
// the request happened and how long it took, static says what code it runs.
// Framework-level spans (Express middleware, DB/Redis clients) and exception
// events are phase 2, with the real SDK or targeted patches.
//
// Safety: the file is a no-op unless WAVI_SPANS_FILE is set, and a patch or
// write failure never crashes the app — telemetry must not take the app down.

var crypto = require("crypto");
var fs = require("fs");
var http = require("http");
var https = require("https");

var spansFile = process.env.WAVI_SPANS_FILE || "";
var serviceName = process.env.WAVI_SERVICE_NAME || "app";

function randomHex(bytes) {
  return crypto.randomBytes(bytes).toString("hex");
}

function emitSpan(req, res, startWallMs, startHr, method, path) {
  var durationNs = Number(process.hrtime.bigint() - startHr);
  var statusCode = res.statusCode || 0;
  var span = {
    traceId: randomHex(16),
    spanId: randomHex(8),
    name: method + " " + path,
    kind: "SERVER",
    startTimeUnixNano: startWallMs * 1e6,
    endTimeUnixNano: startWallMs * 1e6 + durationNs,
    attributes: {
      "http.request.method": method,
      "url.path": path,
      "http.response.status_code": statusCode,
      "service.name": serviceName
    },
    // OTel default is UNSET; ERROR only when the server itself failed.
    status: { code: statusCode >= 500 ? "ERROR" : "UNSET" }
  };
  try {
    fs.appendFileSync(spansFile, JSON.stringify(span) + "\n", "utf8");
  } catch (err) {
    // Telemetry must never crash the app. The missing spans are a gap in
    // the observation, not in the app.
  }
}

function wrapListener(listener) {
  return function (req, res) {
    // Snapshot method + path on arrival: Express rewrites req.url as the
    // request traverses mounted routers, so by the time the response
    // finishes req.url is the stripped remainder ("/api/todos" reads as "/").
    var method = req.method || "GET";
    var path = (req.url || "/").split("?")[0] || "/";
    var startWallMs = Date.now();
    var startHr = process.hrtime.bigint();
    res.on("finish", function () { emitSpan(req, res, startWallMs, startHr, method, path); });
    return listener(req, res);
  };
}

function patch(mod) {
  try {
    var origCreateServer = mod.createServer;
    if (typeof origCreateServer !== "function" || origCreateServer.__waviPatched) return;
    var patched = function (a, b) {
      var options = null;
      var listener = null;
      if (typeof a === "function") listener = a;
      else { options = a; listener = b; }
      if (typeof listener === "function") listener = wrapListener(listener);
      return options ? origCreateServer.call(this, options, listener) : origCreateServer.call(this, listener);
    };
    patched.__waviPatched = true;
    mod.createServer = patched;
  } catch (err) {
    process.stderr.write("wavi observe: could not instrument http: " + err.message + "\n");
  }
}

if (spansFile) {
  patch(http);
  patch(https);
}
