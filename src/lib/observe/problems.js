"use strict";
// Runtime problem detection for `wavi observe`: turns raw spans into a short
// list of things worth looking at (failing routes, exceptions, slow routes,
// slow steps), each with the traces that prove it.

var matchFlow = require("./aggregate.js").matchFlow;

var THRESHOLDS = {
  minRequests: 3,
  errorRatePct: 5,
  highErrorRatePct: 20,
  slowMinMs: 100,
  slowRatio: 3,
  slowHighRatio: 5,
  slowHighMinMs: 1000,
  stepMinMs: 100,
  stepShareOfRequest: 0.5,
  maxTraceIds: 5,
  clientErrorRatePct: 30,
  trendMinRequests: 10,
  trendRatio: 2,
  trendMinIncreaseMs: 20
};

var SEVERITY_ORDER = { high: 0, medium: 1 };

function round1(n) {
  return Math.round(n * 10) / 10;
}

function durationMs(span) {
  var d = Number(span.endTimeUnixNano - span.startTimeUnixNano) / 1e6;
  return isFinite(d) && d > 0 ? d : 0;
}

function percentile(sorted, p) {
  if (sorted.length === 0) return 0;
  var idx = Math.ceil((p / 100) * sorted.length) - 1;
  if (idx < 0) idx = 0;
  if (idx >= sorted.length) idx = sorted.length - 1;
  return sorted[idx];
}

function median(values) {
  if (values.length === 0) return 0;
  var s = values.slice().sort(function (a, b) { return a - b; });
  var mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

function truncate(text, max) {
  text = String(text);
  return text.length > max ? text.slice(0, max - 1) + "…" : text;
}

/** Minimal read of the exception attributes on a span, or null. */
function readException(span) {
  var a = span.attributes || {};
  var type = a["exception.type"];
  var message = a["exception.message"];
  if (type === undefined && message === undefined) return null;
  var file = a["code.throw.filepath"];
  var line = a["code.throw.lineno"];
  if (file === undefined) file = a["code.filepath"];
  if (line === undefined) line = a["code.lineno"];
  return {
    type: type === undefined ? "Error" : String(type),
    message: message === undefined ? "" : String(message),
    file: file === undefined ? null : file,
    line: line === undefined ? null : line
  };
}

function groupByTrace(spans) {
  var map = {};
  var order = [];
  (spans || []).forEach(function (s) {
    if (!s || !s.traceId) return;
    if (!map[s.traceId]) { map[s.traceId] = []; order.push(s.traceId); }
    map[s.traceId].push(s);
  });
  return order.map(function (id) { return map[id]; });
}

function makeProblem(fields) {
  var p = {
    id: fields.id,
    kind: fields.kind,
    severity: fields.severity,
    title: fields.title,
    detail: fields.detail,
    method: fields.method === undefined ? null : fields.method,
    path: fields.path === undefined ? null : fields.path,
    handler: fields.handler || null,
    count: fields.count,
    traceIds: fields.traceIds,
    file: fields.file === undefined ? null : fields.file,
    line: fields.line === undefined ? null : fields.line,
    functionName: fields.functionName === undefined ? null : fields.functionName,
    metrics: {
      errorRate: null,
      errors: null,
      p95Ms: null,
      worstMs: null,
      medianMs: null
    }
  };
  Object.keys(fields.metrics || {}).forEach(function (k) { p.metrics[k] = fields.metrics[k]; });
  return p;
}

function statusOf(r) {
  return Number((r.root.attributes || {})["http.response.status_code"]) || 0;
}

// Step spans are siblings (not nested), so containment is by time. Self time is the step's duration
// minus the union of the intervals of the other steps that lie entirely inside it.
function selfMs(s, steps) {
  var s0 = Number(s.startTimeUnixNano);
  var s1 = Number(s.endTimeUnixNano);
  var inner = [];
  steps.forEach(function (o) {
    if (o === s) return;
    var o0 = Number(o.startTimeUnixNano);
    var o1 = Number(o.endTimeUnixNano);
    if (o0 >= s0 && o1 <= s1) inner.push([o0, o1]);
  });
  inner.sort(function (x, y) { return x[0] - y[0]; });
  var covered = 0;
  var curStart = null;
  var curEnd = null;
  inner.forEach(function (iv) {
    if (curEnd === null || iv[0] > curEnd) {
      if (curEnd !== null) covered += curEnd - curStart;
      curStart = iv[0];
      curEnd = iv[1];
    } else if (iv[1] > curEnd) {
      curEnd = iv[1];
    }
  });
  if (curEnd !== null) covered += curEnd - curStart;
  return Math.max(0, durationMs(s) - covered / 1e6);
}

function detectProblems(spans, flows) {
  flows = flows || [];
  var requests = [];
  var rejections = [];
  var requestSpans = [];
  (spans || []).forEach(function (s) {
    if (s && s.attributes && s.attributes["wavi.event"] === "unhandledRejection") rejections.push(s);
    else requestSpans.push(s);
  });

  groupByTrace(requestSpans).forEach(function (list) {
    var root = null;
    list.forEach(function (s) {
      if (!root && !s.parentSpanId) root = s;
    });
    if (!root) return;
    var a = root.attributes || {};
    var method = a["http.request.method"] || "?";
    var urlPath = a["url.path"] || "/";
    var status = Number(a["http.response.status_code"]) || 0;
    var flow = matchFlow(method, urlPath, flows);
    var failed = status >= 500 || !!(root.status && root.status.code === "ERROR");
    requests.push({
      traceId: root.traceId,
      start: Number(root.startTimeUnixNano) || 0,
      durationMs: durationMs(root),
      failed: failed,
      method: method,
      path: flow ? flow.fullPath : urlPath,
      key: flow ? flow.method + " " + flow.fullPath : method + " " + urlPath,
      handler: flow ? flow.handler || null : null,
      unmatched: !flow,
      spans: list,
      root: root
    });
  });

  var medianMs = round1(median(requests.map(function (r) { return r.durationMs; })));
  var problems = [];
  var max = THRESHOLDS.maxTraceIds;

  function newestFirst(a, b) { return b.start - a.start; }
  function ids(list) { return list.slice(0, max).map(function (r) { return r.traceId; }); }

  // Per-route buckets
  var routes = {};
  requests.forEach(function (r) {
    if (!routes[r.key]) {
      routes[r.key] = { method: r.method, path: r.path, handler: r.handler, reqs: [] };
    }
    routes[r.key].reqs.push(r);
  });

  Object.keys(routes).forEach(function (key) {
    var route = routes[key];
    var reqs = route.reqs;
    var count = reqs.length;
    if (count < THRESHOLDS.minRequests) return;

    // a) errors
    var failing = reqs.filter(function (r) { return r.failed; });
    var errorRate = round1((failing.length / count) * 100);
    if (failing.length && errorRate >= THRESHOLDS.errorRatePct) {
      problems.push(makeProblem({
        id: "errors:" + key,
        kind: "errors",
        severity: errorRate >= THRESHOLDS.highErrorRatePct ? "high" : "medium",
        title: route.method + " " + route.path + " is failing",
        detail: failing.length + " of " + count + " requests returned 5xx (" + errorRate + "%)",
        method: route.method,
        path: route.path,
        handler: route.handler,
        count: failing.length,
        traceIds: ids(failing.slice().sort(newestFirst)),
        metrics: { errorRate: errorRate, errors: failing.length, medianMs: medianMs }
      }));
    }

    // a2) client errors (4xx)
    var clientErrs = reqs.filter(function (r) {
      var st = statusOf(r);
      return st >= 400 && st < 500;
    });
    var clientRate = round1((clientErrs.length / count) * 100);
    if (clientErrs.length && clientRate >= THRESHOLDS.clientErrorRatePct) {
      problems.push(makeProblem({
        id: "client-errors:" + key,
        kind: "client-errors",
        severity: "medium",
        title: route.method + " " + route.path + " has many client errors",
        detail: clientErrs.length + " of " + count + " requests returned 4xx (" + clientRate + "%)",
        method: route.method,
        path: route.path,
        handler: route.handler,
        count: clientErrs.length,
        traceIds: ids(clientErrs.slice().sort(newestFirst)),
        metrics: { errorRate: clientRate, errors: clientErrs.length, medianMs: medianMs }
      }));
    }

    // e) slowing down over the run
    if (count >= THRESHOLDS.trendMinRequests) {
      var byStart = reqs.slice().sort(function (x, y) { return x.start - y.start; });
      var half = Math.floor(count / 2);
      var firstHalf = byStart.slice(0, half);
      var secondHalf = byStart.slice(count - half);
      var firstMedian = round1(median(firstHalf.map(function (r) { return r.durationMs; })));
      var secondMedian = round1(median(secondHalf.map(function (r) { return r.durationMs; })));
      if (secondMedian >= THRESHOLDS.trendRatio * firstMedian &&
          secondMedian - firstMedian >= THRESHOLDS.trendMinIncreaseMs) {
        problems.push(makeProblem({
          id: "slowing-down:" + key,
          kind: "slowing-down",
          severity: "medium",
          title: route.method + " " + route.path + " is getting slower",
          detail: "median rose from " + firstMedian + "ms to " + secondMedian + "ms over this run (" + count + " requests)",
          method: route.method,
          path: route.path,
          handler: route.handler,
          count: count,
          traceIds: secondHalf.slice().sort(function (x, y) { return y.durationMs - x.durationMs; })
            .slice(0, max).map(function (r) { return r.traceId; }),
          metrics: { medianMs: medianMs }
        }));
      }
    }

    // c) slow route
    var sorted = reqs.map(function (r) { return r.durationMs; }).sort(function (x, y) { return x - y; });
    var p95 = round1(percentile(sorted, 95));
    if (p95 >= Math.max(THRESHOLDS.slowMinMs, THRESHOLDS.slowRatio * medianMs)) {
      var high = p95 >= THRESHOLDS.slowHighRatio * medianMs && p95 >= THRESHOLDS.slowHighMinMs;
      problems.push(makeProblem({
        id: "slow-route:" + key,
        kind: "slow-route",
        severity: high ? "high" : "medium",
        title: route.method + " " + route.path + " is slow",
        detail: "p95 " + p95 + "ms vs app median " + medianMs + "ms over " + count + " requests",
        method: route.method,
        path: route.path,
        handler: route.handler,
        count: count,
        traceIds: ids(reqs.slice().sort(function (x, y) { return y.durationMs - x.durationMs; })),
        metrics: { p95Ms: p95, worstMs: round1(sorted[sorted.length - 1]), medianMs: medianMs }
      }));
    }
  });

  // b) exceptions
  var excGroups = {};
  requests.forEach(function (r) {
    var found = null;
    r.spans.forEach(function (s) {
      var e = readException(s);
      if (!e) return;
      // Prefer a span that carries explicit throw attributes.
      var explicit = (s.attributes || {})["code.throw.filepath"] !== undefined;
      if (!found || (explicit && !found.explicit)) found = { exc: e, explicit: explicit };
    });
    if (!found) return;
    var e = found.exc;
    var key = e.type + "|" + e.message + "|" + e.file + ":" + e.line;
    if (!excGroups[key]) excGroups[key] = { exc: e, reqs: [] };
    excGroups[key].reqs.push(r);
  });
  Object.keys(excGroups).forEach(function (key) {
    var g = excGroups[key];
    var e = g.exc;
    var reqs = g.reqs.slice().sort(newestFirst);
    var routeNames = [];
    reqs.forEach(function (r) {
      var n = r.method + " " + r.path;
      if (routeNames.indexOf(n) === -1) routeNames.push(n);
    });
    var first = g.reqs[0];
    problems.push(makeProblem({
      id: "exception:" + key,
      kind: "exception",
      severity: "high",
      title: e.type + ": " + truncate(e.message, 120),
      detail: "Thrown at " + e.file + ":" + e.line + " — " + reqs.length + " time" + (reqs.length === 1 ? "" : "s") +
        " in " + routeNames.slice(0, 3).join(", "),
      method: first.method,
      path: first.path,
      handler: first.handler,
      count: reqs.length,
      traceIds: ids(reqs),
      file: e.file,
      line: e.line,
      metrics: { medianMs: medianMs }
    }));
  });

  // g) unhandled promise rejections (standalone spans, not requests)
  var rejGroups = {};
  rejections.forEach(function (s) {
    var e = readException(s) || { type: "Error", message: "", file: null, line: null };
    var key = e.type + "|" + e.message + "|" + e.file + ":" + e.line;
    if (!rejGroups[key]) rejGroups[key] = { exc: e, n: 0 };
    rejGroups[key].n++;
  });
  Object.keys(rejGroups).forEach(function (key) {
    var g = rejGroups[key];
    var e = g.exc;
    problems.push(makeProblem({
      id: "unhandled-rejection:" + key,
      kind: "unhandled-rejection",
      severity: "high",
      title: e.type + ": " + truncate(e.message, 120),
      detail: "Thrown at " + e.file + ":" + e.line + " — " + g.n + " time" + (g.n === 1 ? "" : "s") +
        ", not caught by any handler. The process may crash.",
      method: null,
      path: null,
      handler: null,
      count: g.n,
      traceIds: [],
      file: e.file,
      line: e.line,
      functionName: null,
      metrics: { medianMs: medianMs }
    }));
  });

  // f) swallowed errors: exception recorded but the request did not fail
  var swallowed = {};
  requests.forEach(function (r) {
    // Only successful-looking responses: a 4xx with an exception is usually bad client input.
    if (r.failed || statusOf(r) >= 400) return;
    var found = null;
    r.spans.forEach(function (s) {
      var e = readException(s);
      if (!e) return;
      var explicit = (s.attributes || {})["code.throw.filepath"] !== undefined;
      if (!found || (explicit && !found.explicit)) found = { exc: e, explicit: explicit };
    });
    if (!found) return;
    if (!swallowed[r.key]) swallowed[r.key] = { first: r, exc: found.exc, reqs: [] };
    swallowed[r.key].reqs.push(r);
  });
  Object.keys(swallowed).forEach(function (key) {
    var g = swallowed[key];
    var reqs = g.reqs.slice().sort(newestFirst);
    var statuses = [];
    reqs.forEach(function (r) {
      var st = statusOf(r);
      if (statuses.indexOf(st) === -1) statuses.push(st);
    });
    var n = reqs.length;
    problems.push(makeProblem({
      id: "swallowed-error:" + key,
      kind: "swallowed-error",
      severity: "medium",
      title: g.first.method + " " + g.first.path + " hides errors",
      detail: n + " request" + (n === 1 ? "" : "s") + " recorded an exception but returned " +
        statuses.slice(0, 3).join(", ") + ". The handler caught it, so the client never saw a 5xx.",
      method: g.first.method,
      path: g.first.path,
      handler: g.first.handler,
      count: n,
      traceIds: ids(reqs),
      file: g.exc.file,
      line: g.exc.line,
      metrics: { errors: n, medianMs: medianMs }
    }));
  });

  // d) slow steps
  var stepGroups = {};
  requests.forEach(function (r) {
    var steps = r.spans.filter(function (s) {
      return s.parentSpanId && (s.attributes || {})["wavi.event"] === undefined;
    });
    steps.forEach(function (s) {
      var d = selfMs(s, steps);
      if (d < THRESHOLDS.stepMinMs || d < THRESHOLDS.stepShareOfRequest * r.durationMs) return;
      var a = s.attributes || {};
      var key = a["code.filepath"] + ":" + a["code.lineno"] + " " + a["code.function"];
      if (!stepGroups[key]) {
        stepGroups[key] = {
          file: a["code.filepath"] === undefined ? null : a["code.filepath"],
          line: a["code.lineno"] === undefined ? null : a["code.lineno"],
          fn: a["code.function"] || null,
          occ: []
        };
      }
      stepGroups[key].occ.push({ ms: d, req: r });
    });
  });
  Object.keys(stepGroups).forEach(function (key) {
    var g = stepGroups[key];
    g.occ.sort(function (x, y) { return y.ms - x.ms; });
    var worst = g.occ[0];
    var seen = {};
    var traceIds = [];
    g.occ.forEach(function (o) {
      if (!seen[o.req.traceId] && traceIds.length < max) {
        seen[o.req.traceId] = true;
        traceIds.push(o.req.traceId);
      }
    });
    problems.push(makeProblem({
      id: "slow-step:" + key,
      kind: "slow-step",
      severity: "medium",
      title: (g.fn || "step") + " is slow",
      detail: g.occ.length + " slow call" + (g.occ.length === 1 ? "" : "s") + ", worst " + round1(worst.ms) +
        "ms self time in " + worst.req.method + " " + worst.req.path,
      method: worst.req.method,
      path: worst.req.path,
      handler: worst.req.handler,
      count: g.occ.length,
      traceIds: traceIds,
      file: g.file,
      line: g.line,
      functionName: g.fn,
      metrics: { worstMs: round1(worst.ms), medianMs: medianMs }
    }));
  });

  problems.sort(function (a, b) {
    return (SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity]) ||
      (b.count - a.count) ||
      (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  });

  return { requests: requests.length, baseline: { medianMs: medianMs }, problems: problems };
}

module.exports = {
  THRESHOLDS: THRESHOLDS,
  detectProblems: detectProblems
};
