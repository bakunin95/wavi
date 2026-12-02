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
// What it does NOT do (yet): DB/Redis client spans. The route, handler and
// store steps come from the static system map, which is the whole point of
// the join: runtime says the request happened and how long it took, static
// says what code it runs. Framework-level spans (Express middleware, route
// and error layers) and exception events are emitted here; unhandled
// rejections get a standalone span, and in-flight spans are flushed on
// SIGINT/SIGTERM so a fast shutdown loses nothing.
//
// Safety: the file is a no-op unless WAVI_SPANS_FILE is set, and a patch or
// write failure never crashes the app — telemetry must not take the app down.

var crypto = require("crypto");
var fs = require("fs");
var http = require("http");
var https = require("https");

var spansFile = process.env.WAVI_SPANS_FILE || "";
var serviceName = process.env.WAVI_SERVICE_NAME || "app";

// Requests currently being served. A fast shutdown can kill the app before
// res "finish" runs, so SIGINT/SIGTERM flush these before the app dies.
var inflight = [];

function randomHex(bytes) {
  return crypto.randomBytes(bytes).toString("hex");
}

function writeSpan(span) {
  try {
    fs.appendFileSync(spansFile, JSON.stringify(span) + "\n", "utf8");
  } catch (err) {
    // A missing span is a gap in the observation, never a crash.
  }
}

function emitSpan(req, res, startWallMs, startHr, method, path) {
  var trace = req.__waviTrace || { traceId: randomHex(16), spanId: randomHex(8) };
  if (trace.emitted) return;
  trace.emitted = true;
  var at = inflight.indexOf(trace);
  if (at !== -1) inflight.splice(at, 1);
  var durationNs = Number(process.hrtime.bigint() - startHr);
  var statusCode = res.statusCode || 0;
  flushPending(trace);
  var rootAttrs = {
    "http.request.method": method,
    "url.path": path,
    "http.response.status_code": statusCode,
    "service.name": serviceName
  };
  // The response never completed (emitted from "close" with end() unfinished,
  // or flushed on shutdown while still in flight) — the request happened and
  // the span counts, but it must read as incomplete, not clean.
  if (res && res.finished === false) rootAttrs["wavi.response.incomplete"] = true;
  if (trace.error) {
    try {
      var exAttrs = exceptionAttributes(trace.error);
      for (var k in exAttrs) rootAttrs[k] = exAttrs[k];
    } catch (e) { /* instrumentation only */ }
  }
  var span = {
    traceId: trace.traceId,
    spanId: trace.spanId,
    name: method + " " + path,
    kind: "SERVER",
    startTimeUnixNano: startWallMs * 1e6,
    endTimeUnixNano: startWallMs * 1e6 + durationNs,
    attributes: rootAttrs,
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
  if (!listener || listener.__waviWrapped) return listener;
  var wrapped = function (req, res) {
    // Snapshot method + path on arrival: Express rewrites req.url as the
    // request traverses mounted routers, so by the time the response
    // finishes req.url is the stripped remainder ("/api/todos" reads as "/").
    var method = req.method || "GET";
    var path = (req.url || "/").split("?")[0] || "/";
    var startWallMs = Date.now();
    var startHr = process.hrtime.bigint();
    try {
      req.__waviTrace = { traceId: randomHex(16), spanId: randomHex(8), startWallMs: startWallMs,
        startHr: startHr, order: 0, pending: [], req: req, res: res, method: method, path: path };
      inflight.push(req.__waviTrace);
    } catch (err) { /* instrumentation only */ }
    res.on("finish", function () { emitSpan(req, res, startWallMs, startHr, method, path); });
    // "finish" never fires when the response stream never completes — e.g.
    // express-session wraps res.end to save the session first, and a dead
    // session store (MongoStore with no MongoDB) hangs it forever, so the
    // request is served but its root span is never written and its handler
    // steps stay stuck in pending. "close" always fires (on abort, on socket
    // close, on process death), so emit there too; emitSpan's emitted guard
    // means the first of the two wins and a clean response is unchanged.
    res.on("close", function () { emitSpan(req, res, startWallMs, startHr, method, path); });
    return listener(req, res);
  };
  wrapped.__waviWrapped = true;
  return wrapped;
}

// Some frameworks create the server with no listener and attach the handler
// later: createServer().on("request", handler) (tinyhttp does this). The
// createServer patch never sees that handler, so no spans are emitted at
// all. Wrap "request" listeners attached via on/addListener/prependListener
// too — a handler attached after createServer is the same request.
function patchServerOn(mod) {
  try {
    var Server = mod.Server;
    if (!Server || !Server.prototype || Server.prototype.__waviOnPatched) return;
    var proto = Server.prototype;
    ["on", "addListener", "prependListener"].forEach(function (name) {
      var orig = proto[name];
      if (typeof orig !== "function") return;
      var patched = function (event, listener) {
        if (event === "request" && typeof listener === "function") {
          listener = wrapListener(listener);
        }
        return orig.call(this, event, listener);
      };
      patched.__waviPatched = true;
      proto[name] = patched;
    });
    Server.prototype.__waviOnPatched = true;
  } catch (err) {
    process.stderr.write("wavi observe: could not instrument server.on: " + err.message + "\n");
  }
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

// ---- Express layer spans -------------------------------------------------
// Each Layer records where it was registered (first stack frame outside
// express/node_modules/this file) when constructed; handle_request/handle_error
// then emit one INTERNAL child span per invocation, parented to the root.

var ROUTE_FILE = /[\\/](?:express[\\/]lib[\\/]router|router[\\/]lib)[\\/]route\.js$/;

function captureLocation() {
  var old = Error.stackTraceLimit;
  var stack;
  try {
    Error.stackTraceLimit = 30;
    stack = new Error().stack || "";
  } finally {
    Error.stackTraceLimit = old;
  }
  var info = { file: "", line: 0, isRoute: false, skip: false };
  var lines = stack.split("\n").slice(1);
  for (var i = 0; i < lines.length; i++) {
    if (lines[i].indexOf("lazyrouter") !== -1) info.skip = true;
    // Same anchored form as exceptionAttributes: a bare ESM top-level frame
    // reads "at file:///path/f.js:27:5" (no function name, no parens), and the
    // old unanchored pattern captured the "at " prefix and the file:// scheme
    // into the filepath, which broke the trace→code drill-down.
    var m = /^\s*at\s+(?:.*?\s+\()?(.+?):(\d+):(\d+)\)?\s*$/.exec(lines[i]);
    if (!m) continue;
    var file = m[1].replace(/^file:\/\/\/?/, process.platform === "win32" ? "" : "/");
    if (file.indexOf("node:") === 0 || file === __filename) continue;
    if (ROUTE_FILE.test(file)) { info.isRoute = true; continue; }
    if (/[\\/]node_modules[\\/]/.test(file) || /[\\/]express[\\/]lib[\\/]/.test(file)) continue;
    info.file = file;
    info.line = Number(m[2]);
    break;
  }
  return info;
}

function exceptionAttributes(err) {
  var attrs = {};
  try {
    var type = "Error";
    if (err && typeof err === "object" && err.constructor && typeof err.constructor.name === "string" && err.constructor.name) {
      type = err.constructor.name;
    }
    attrs["exception.type"] = type;
    attrs["exception.message"] = String((err && err.message) || err);
    var stack = err && typeof err.stack === "string" ? err.stack : "";
    if (stack) attrs["exception.stacktrace"] = stack.length > 4000 ? stack.slice(0, 3997) + "..." : stack;
    var lines = stack.split("\n");
    for (var i = 0; i < lines.length; i++) {
      var m = /^\s*at\s+(?:.*?\s+\()?(.+?):(\d+):(\d+)\)?\s*$/.exec(lines[i]);
      if (!m) continue;
      var file = m[1].replace(/^file:\/\/\/?/, process.platform === "win32" ? "" : "/");
      if (file.indexOf("node:") === 0 || file === __filename || /[\\/]setup\.cjs$/.test(file)) continue;
      if (/[\\/]node_modules[\\/]/.test(file) || /[\\/]express[\\/]lib[\\/]/.test(file) || /[\\/]router[\\/]lib[\\/]/.test(file)) continue;
      attrs["code.throw.filepath"] = file;
      attrs["code.throw.lineno"] = Number(m[2]);
      break;
    }
  } catch (e) { /* instrumentation only */ }
  return attrs;
}

function flushPending(trace) {
  var list = trace.pending;
  trace.pending = [];
  for (var i = 0; i < list.length; i++) list[i](null);
}

function startStep(layer, req, kind, incomingError) {
  var trace = req.__waviTrace;
  var info = layer.__waviInfo;
  if (!trace || !info || info.skip || layer.route) return null;
  var fn = layer.handle;
  var fnName = (fn && fn.name) || "anonymous";
  var stepKind = kind === "error" ? "error" : (info.isRoute ? "route" : "middleware");
  var stepPath = "*";
  if (stepKind === "route") stepPath = (req.route && typeof req.route.path === "string") ? req.route.path : "*";
  else if (typeof layer.__waviPath === "string") stepPath = layer.__waviPath;
  var startMs = Date.now();
  var startHr = process.hrtime.bigint();
  var step = { done: false, order: trace.order++ };
  step.end = function (err) {
    if (step.done) return;
    step.done = true;
    try {
      var durationNs = Number(process.hrtime.bigint() - startHr);
      var failed = err || incomingError;
      var status = { code: failed ? "ERROR" : "UNSET" };
      var attributes = {
        "wavi.step.kind": stepKind,
        "wavi.step.path": stepPath,
        "wavi.step.order": step.order,
        "code.function": fnName,
        "code.filepath": info.file,
        "code.lineno": info.line,
        "service.name": serviceName
      };
      if (failed) {
        status.attributes = { "exception.message": String((failed && failed.message) || failed) };
        trace.error = failed;
        var exAttrs = exceptionAttributes(failed);
        for (var k in exAttrs) attributes[k] = exAttrs[k];
      }
      writeSpan({
        traceId: trace.traceId,
        spanId: randomHex(8),
        parentSpanId: trace.spanId,
        name: stepKind + " " + fnName,
        kind: "INTERNAL",
        startTimeUnixNano: startMs * 1e6,
        endTimeUnixNano: startMs * 1e6 + durationNs,
        attributes: attributes,
        status: status
      });
    } catch (e) { /* instrumentation only */ }
  };
  trace.pending.push(step.end);
  return step;
}

function wrapInvoker(proto, name, isError) {
  var orig = proto[name];
  if (typeof orig !== "function") return false;
  proto[name] = function () {
    var step = null;
    var args = arguments;
    try {
      var req = isError ? args[1] : args[0];
      var fnLen = this.handle && this.handle.length;
      if (req && req.__waviTrace && (isError ? fnLen === 4 : fnLen <= 3)) {
        step = startStep(this, req, isError ? "error" : "step", isError ? args[0] : null);
        if (step) {
          var nextIdx = args.length - 1;
          var origNext = args[nextIdx];
          if (typeof origNext === "function") {
            args = Array.prototype.slice.call(args);
            args[nextIdx] = function (err) {
              step.end(err && err !== "route" && err !== "router" ? err : null);
              return origNext.apply(this, arguments);
            };
          }
        }
      }
    } catch (e) { step = null; args = arguments; }
    try {
      return orig.apply(this, args);
    } catch (err) {
      if (step) step.end(err);
      throw err;
    }
  };
  return true;
}

function patchExpress() {
  var layerPath = null;
  var tries = [
    function () { return require.resolve("express/lib/router/layer.js", { paths: [process.cwd()] }); },
    function () {
      var pkg = require.resolve("express/package.json", { paths: [process.cwd()] });
      return require.resolve("router/lib/layer.js", { paths: [require("path").dirname(pkg)] });
    }
  ];
  for (var i = 0; i < tries.length && !layerPath; i++) {
    try { layerPath = tries[i](); } catch (err) { /* try next */ }
  }
  if (!layerPath) return;
  try {
    var Layer = require(layerPath);
    if (typeof Layer !== "function" || Layer.__waviPatched) return;
    var proto = Layer.prototype;
    var ok = wrapInvoker(proto, "handle_request", false) && wrapInvoker(proto, "handle_error", true);
    if (!ok) {
      ok = wrapInvoker(proto, "handleRequest", false) && wrapInvoker(proto, "handleError", true);
    }
    if (!ok) return;
    var Wrapped = function (path) {
      var inst = Reflect.construct(Layer, arguments, new.target || Wrapped);
      try {
        inst.__waviInfo = captureLocation();
        inst.__waviPath = path;
      } catch (err) { /* instrumentation only */ }
      return inst;
    };
    Wrapped.prototype = proto;
    Wrapped.__waviPatched = true;
    Layer.__waviPatched = true;
    require.cache[layerPath].exports = Wrapped;
  } catch (err) {
    process.stderr.write("wavi observe: could not instrument express: " + err.message + "\n");
  }
}

// ---- Shutdown flush ------------------------------------------------------
// A fast shutdown (Ctrl-C / dashboard Stop right after a response) can kill
// the app before res "finish" runs, losing the in-flight root spans — the
// error step was already written at throw time, the root span was not. Flush
// them on SIGINT/SIGTERM, then re-deliver the signal so the app dies exactly
// as it would have (its own handlers still run for the re-delivered signal).
function flushInflight() {
  var list = inflight.slice();
  inflight = [];
  for (var i = 0; i < list.length; i++) {
    var t = list[i];
    if (!t || t.emitted) continue;
    try { emitSpan(t.req, t.res, t.startWallMs, t.startHr, t.method, t.path); } catch (e) { /* instrumentation only */ }
  }
}

function installSignalFlush() {
  ["SIGINT", "SIGTERM"].forEach(function (sig) {
    process.on(sig, function onSignal() {
      try { flushInflight(); } catch (e) { /* instrumentation only */ }
      process.removeListener(sig, onSignal);
      try { process.kill(process.pid, sig); } catch (e) { /* already gone */ }
    });
  });
}

// process.exit() skips signal handlers and "beforeExit", so an app that
// dies by process.exit (mongoose kills hackathon-starter this way, mid-flight)
// would still lose in-flight spans. Flush first, then exit as the app asked.
function installExitFlush() {
  try {
    var origExit = process.exit;
    if (typeof origExit !== "function" || origExit.__waviPatched) return;
    var patched = function (code) {
      try { flushInflight(); } catch (e) { /* instrumentation only */ }
      return origExit.call(process, code);
    };
    patched.__waviPatched = true;
    process.exit = patched;
  } catch (err) { /* instrumentation only */ }
}

// ---- Unhandled promise rejections ---------------------------------------
// Record one standalone span per rejection. Adding a listener disables Node's
// default crash, so when the app had no handler of its own we re-throw on the
// next tick, which surfaces as the same uncaught exception as before.

function installRejectionCapture() {
  // The app registers its handlers after this preload runs, so the check has
  // to happen when the event fires, not at install time.
  process.on("unhandledRejection", function onRejection(reason) {
    try {
      var now = Date.now() * 1e6;
      writeSpan({
        traceId: randomHex(16),
        spanId: randomHex(8),
        name: "unhandledRejection",
        kind: "INTERNAL",
        startTimeUnixNano: now,
        endTimeUnixNano: now,
        attributes: Object.assign({ "wavi.event": "unhandledRejection", "service.name": serviceName }, exceptionAttributes(reason)),
        status: { code: "ERROR" }
      });
    } catch (e) { /* instrumentation only */ }
    var others = process.listeners("unhandledRejection").filter(function (l) { return l !== onRejection; });
    if (others.length === 0) {
      process.nextTick(function () { throw reason; });
    }
  });
}

if (spansFile) {
  patch(http);
  patch(https);
  patchServerOn(http);
  patchServerOn(https);
  patchExpress();
  installSignalFlush();
  installExitFlush();
  installRejectionCapture();
}
