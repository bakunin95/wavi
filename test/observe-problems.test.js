"use strict";
// `wavi observe` problem detection over synthetic spans.
var assert = require("assert");
var problemsLib = require("../src/lib/observe/problems.js");

var detectProblems = problemsLib.detectProblems;
var seq = 0;

function request(opts) {
  seq++;
  var traceId = "t" + seq;
  var start = (opts.at || seq * 1000) * 1e6;
  var dur = opts.ms || 10;
  var attrs = {
    "http.request.method": opts.method || "GET",
    "url.path": opts.path || "/items",
    "http.response.status_code": opts.status || 200
  };
  Object.keys(opts.attrs || {}).forEach(function (k) { attrs[k] = opts.attrs[k]; });
  var spans = [{
    traceId: traceId,
    spanId: "r" + seq,
    kind: "SERVER",
    startTimeUnixNano: start,
    endTimeUnixNano: start + dur * 1e6,
    attributes: attrs,
    status: { code: (opts.status || 200) >= 500 ? "ERROR" : "UNSET" }
  }];
  (opts.children || []).forEach(function (c, i) {
    spans.push({
      traceId: traceId,
      spanId: "c" + seq + "_" + i,
      parentSpanId: "r" + seq,
      kind: "INTERNAL",
      startTimeUnixNano: start + (c.at || 0) * 1e6,
      endTimeUnixNano: start + ((c.at || 0) + c.ms) * 1e6,
      attributes: c.attrs || {},
      status: { code: "UNSET" }
    });
  });
  return spans;
}

function many(n, opts) {
  var out = [];
  for (var i = 0; i < n; i++) out = out.concat(request(opts));
  return out;
}

function ofKind(result, kind) {
  return result.problems.filter(function (p) { return p.kind === kind; });
}

describe("observe problems", function () {
  it("handles empty input", function () {
    var r = detectProblems([], []);
    assert.strictEqual(r.requests, 0);
    assert.strictEqual(r.baseline.medianMs, 0);
    assert.deepStrictEqual(r.problems, []);
    assert.deepStrictEqual(detectProblems(undefined, undefined).problems, []);
  });

  it("reports nothing for healthy traffic", function () {
    var r = detectProblems(many(6, { ms: 10 }), []);
    assert.strictEqual(r.requests, 6);
    assert.deepStrictEqual(r.problems, []);
  });

  it("flags a failing route", function () {
    var spans = request({ path: "/pay", status: 200 })
      .concat(request({ path: "/pay", status: 500 }), request({ path: "/pay", status: 500 }));
    var r = detectProblems(spans, []);
    var errs = ofKind(r, "errors");
    assert.strictEqual(errs.length, 1);
    assert.strictEqual(errs[0].severity, "high");
    assert.strictEqual(errs[0].traceIds.length, 2);
    assert.strictEqual(errs[0].title, "GET /pay is failing");
  });

  it("needs at least 3 requests for an errors problem", function () {
    var spans = request({ path: "/pay", status: 500 }).concat(request({ path: "/pay", status: 500 }));
    assert.strictEqual(ofKind(detectProblems(spans, []), "errors").length, 0);
  });

  it("flags a slow route against the app baseline", function () {
    var spans = many(5, { path: "/fast", ms: 10 }).concat(many(3, { path: "/slow", ms: 400 }));
    var r = detectProblems(spans, []);
    var slow = ofKind(r, "slow-route");
    assert.strictEqual(slow.length, 1);
    assert.strictEqual(slow[0].path, "/slow");
    assert.strictEqual(slow[0].severity, "medium");
    assert.strictEqual(slow[0].metrics.p95Ms, 400);
  });

  it("flags an exception with its throw site", function () {
    var spans = request({
      path: "/orders",
      status: 500,
      attrs: {
        "exception.type": "Error",
        "exception.message": "kitchen on fire",
        "code.throw.filepath": "/app/routes/orders.js",
        "code.throw.lineno": 8
      }
    });
    var exc = ofKind(detectProblems(spans, []), "exception");
    assert.strictEqual(exc.length, 1);
    assert.ok(exc[0].title.indexOf("kitchen on fire") !== -1);
    assert.strictEqual(exc[0].file, "/app/routes/orders.js");
    assert.strictEqual(exc[0].line, 8);
    assert.strictEqual(exc[0].severity, "high");
  });

  it("flags an unhandled rejection without counting it as a request", function () {
    var spans = request({ path: "/ok" }).concat([{
      traceId: "rej1",
      spanId: "rejspan1",
      name: "unhandledRejection",
      kind: "INTERNAL",
      startTimeUnixNano: 5e12,
      endTimeUnixNano: 5e12,
      attributes: {
        "wavi.event": "unhandledRejection",
        "exception.type": "Error",
        "exception.message": "unhandled boom",
        "code.throw.filepath": "/app/server.js",
        "code.throw.lineno": 12
      },
      status: { code: "ERROR" }
    }]);
    var r = detectProblems(spans, []);
    assert.strictEqual(r.requests, 1);
    var rej = ofKind(r, "unhandled-rejection");
    assert.strictEqual(rej.length, 1);
    assert.strictEqual(rej[0].count, 1);
    assert.strictEqual(rej[0].traceIds.length, 0);
    assert.strictEqual(rej[0].file, "/app/server.js");
    assert.strictEqual(rej[0].line, 12);
    assert.strictEqual(rej[0].severity, "high");
  });

  it("flags a slow step that dominates its request", function () {
    var spans = request({
      ms: 320,
      children: [{
        ms: 300,
        attrs: { "wavi.step.kind": "route", "code.function": "createOrder", "code.filepath": "/app/routes/orders.js", "code.lineno": 7 }
      }]
    });
    var steps = ofKind(detectProblems(spans, []), "slow-step");
    assert.strictEqual(steps.length, 1);
    assert.strictEqual(steps[0].functionName, "createOrder");
    assert.strictEqual(steps[0].file, "/app/routes/orders.js");
    assert.strictEqual(steps[0].line, 7);
    assert.strictEqual(steps[0].metrics.worstMs, 300);
  });

  it("does not blame a middleware for time spent in the route it calls", function () {
    var spans = request({
      ms: 320,
      children: [
        { ms: 300, attrs: { "wavi.step.kind": "middleware", "code.function": "wrapper", "code.filepath": "/app/mw.js", "code.lineno": 1 } },
        { at: 10, ms: 280, attrs: { "wavi.step.kind": "route", "code.function": "handler", "code.filepath": "/app/routes.js", "code.lineno": 2 } }
      ]
    });
    var steps = ofKind(detectProblems(spans, []), "slow-step");
    assert.strictEqual(steps.length, 1);
    assert.strictEqual(steps[0].functionName, "handler");
    assert.strictEqual(steps[0].metrics.worstMs, 280);
  });

  it("merges overlapping inner steps when computing self time", function () {
    var spans = request({
      ms: 200,
      children: [
        { ms: 400, attrs: { "code.function": "outer", "code.filepath": "/app/mw.js", "code.lineno": 1 } },
        { at: 0, ms: 200, attrs: { "code.function": "innerA", "code.filepath": "/app/a.js", "code.lineno": 1 } },
        { at: 100, ms: 200, attrs: { "code.function": "innerB", "code.filepath": "/app/b.js", "code.lineno": 1 } }
      ]
    });
    var steps = ofKind(detectProblems(spans, []), "slow-step");
    var outer = steps.filter(function (p) { return p.functionName === "outer"; });
    assert.strictEqual(outer.length, 1);
    assert.strictEqual(outer[0].metrics.worstMs, 100);
    assert.ok(outer[0].detail.indexOf("100ms self time") !== -1);
  });

  it("flags a route with many client errors", function () {
    var spans = many(2, { path: "/x", status: 200 }).concat(many(2, { path: "/x", status: 404 }));
    var found = ofKind(detectProblems(spans, []), "client-errors");
    assert.strictEqual(found.length, 1);
    assert.strictEqual(found[0].severity, "medium");
    assert.strictEqual(found[0].count, 2);
    var few = many(3, { path: "/x", status: 200 }).concat(request({ path: "/x", status: 404 }));
    assert.strictEqual(ofKind(detectProblems(few, []), "client-errors").length, 0);
  });

  it("flags a swallowed error but not a failed request", function () {
    var exc = { "exception.type": "Error", "exception.message": "handled" };
    var ok = detectProblems(request({ attrs: exc, status: 200 }), []);
    var sw = ofKind(ok, "swallowed-error");
    assert.strictEqual(sw.length, 1);
    assert.strictEqual(sw[0].severity, "medium");
    assert.strictEqual(sw[0].count, 1);
    assert.strictEqual(sw[0].traceIds.length, 1);
    var bad = detectProblems(request({ attrs: exc, status: 500 }), []);
    assert.strictEqual(ofKind(bad, "swallowed-error").length, 0);
  });

  it("flags a route that is slowing down over the run", function () {
    var spans = many(5, { path: "/t", ms: 10 }).concat(many(5, { path: "/t", ms: 50 }));
    var found = ofKind(detectProblems(spans, []), "slowing-down");
    assert.strictEqual(found.length, 1);
    assert.strictEqual(found[0].severity, "medium");
    assert.strictEqual(found[0].count, 10);
    assert.strictEqual(ofKind(detectProblems(many(10, { path: "/t", ms: 10 }), []), "slowing-down").length, 0);
  });

  it("uses matched flows for the route key and handler", function () {
    var handler = { name: "createOrder", file: "routes/orders.js", line: 7 };
    var flows = [{ method: "POST", fullPath: "/orders/:id", handler: handler }];
    var spans = many(3, { method: "POST", path: "/orders/42", status: 500 });
    var errs = ofKind(detectProblems(spans, flows), "errors");
    assert.strictEqual(errs.length, 1);
    assert.strictEqual(errs[0].path, "/orders/:id");
    assert.deepStrictEqual(errs[0].handler, handler);
    assert.strictEqual(errs[0].id, "errors:POST /orders/:id");
  });
});
