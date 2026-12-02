"use strict";
// Aggregation for `wavi observe`: load the spans the preload wrote, match
// each request to a static route flow, and summarise per-route health.
//
// The correlation is the join between the two kinds of intelligence: a span
// knows the request happened (method, path, status, duration); a flow knows
// what code it runs (handler file:line, store/external steps, confidence).
// A request whose path matches no flow is reported as unmatched, not dropped
// — static assets, favicons and genuinely unmapped routes are all visible.

var fs = require("fs");
var path = require("path");
var pathPatternToRegExp = require("../systemMap/routeFlows").pathPatternToRegExp;

/** Load spans.jsonl: one OTel-shaped span per line; bad lines are skipped. */
function loadSpans(filePath) {
  var spans = [];
  var raw;
  try {
    raw = fs.readFileSync(filePath, "utf8");
  } catch (err) {
    return spans;
  }
  raw.split("\n").forEach(function (line) {
    if (!line.trim()) return;
    try {
      var span = JSON.parse(line);
      if (span && span.attributes) spans.push(span);
    } catch (err) {
      // A torn line (killed mid-write) is dropped, not fatal.
    }
  });
  return spans;
}

/** Request spans only: child step spans have a parentSpanId and are INTERNAL,
 * and standalone event spans (e.g. unhandledRejection) are INTERNAL too.
 * traces.json holds one span per request; the step spans live in spans.jsonl. */
function rootSpans(spans) {
  return spans.filter(function (span) { return span && !span.parentSpanId && span.kind !== "INTERNAL"; });
}

/** Match a request to a static flow by method + path pattern. */
function matchFlow(method, requestPath, flows) {
  for (var i = 0; i < flows.length; i++) {
    var flow = flows[i];
    if ((flow.method || "") !== (method || "")) continue;
    try {
      if (pathPatternToRegExp(flow.fullPath).test(requestPath)) return flow;
    } catch (err) {
      // A pattern that does not compile never matches.
    }
  }
  return null;
}

function percentile(sorted, p) {
  if (sorted.length === 0) return 0;
  var idx = Math.ceil((p / 100) * sorted.length) - 1;
  if (idx < 0) idx = 0;
  if (idx >= sorted.length) idx = sorted.length - 1;
  return sorted[idx];
}

function round1(n) {
  return Math.round(n * 10) / 10;
}

/**
 * @param {Array} spans - from loadSpans
 * @param {Array} flows - system-map flows ({ method, fullPath, handler, confidence })
 * @returns {{ total, routes: [...], unmatchedCount, unmatchedPaths: [...] }}
 * Each route: { method, path, handler, confidence, count, errors, errorRate,
 *   avgMs, p50Ms, p95Ms, slowestMs }.
 */
function aggregate(spans, flows) {
  // Only request spans count: child step spans (middleware, route, error) have a
  // parentSpanId and are INTERNAL, so they are not requests.
  spans = rootSpans(spans);
  var byKey = {};
  var unmatchedPaths = {};
  var unmatchedCount = 0;

  spans.forEach(function (span) {
    var attrs = span.attributes || {};
    var method = attrs["http.request.method"] || "?";
    var requestPath = attrs["url.path"] || "/";
    var status = attrs["http.response.status_code"] || 0;
    var durationMs = Number(span.endTimeUnixNano - span.startTimeUnixNano) / 1e6;
    if (!isFinite(durationMs) || durationMs < 0) durationMs = 0;

    var flow = matchFlow(method, requestPath, flows || []);
    var key;
    if (flow) {
      key = flow.method + " " + flow.fullPath;
    } else {
      key = method + " " + requestPath + " (unmatched)";
      unmatchedCount++;
      unmatchedPaths[method + " " + requestPath] = (unmatchedPaths[method + " " + requestPath] || 0) + 1;
    }
    if (!byKey[key]) {
      byKey[key] = {
        method: method,
        path: flow ? flow.fullPath : requestPath,
        handler: flow ? flow.handler : null,
        confidence: flow ? flow.confidence : null,
        unmatched: !flow,
        count: 0,
        errors: 0,
        durations: []
      };
    }
    var row = byKey[key];
    row.count++;
    if (status >= 500) row.errors++;
    row.durations.push(durationMs);
  });

  var routes = Object.keys(byKey).map(function (key) {
    var row = byKey[key];
    row.durations.sort(function (a, b) { return a - b; });
    var sum = row.durations.reduce(function (n, d) { return n + d; }, 0);
    return {
      method: row.method,
      path: row.path,
      handler: row.handler,
      confidence: row.confidence,
      unmatched: row.unmatched,
      count: row.count,
      errors: row.errors,
      errorRate: row.count ? round1((row.errors / row.count) * 100) : 0,
      avgMs: row.count ? round1(sum / row.count) : 0,
      p50Ms: round1(percentile(row.durations, 50)),
      p95Ms: round1(percentile(row.durations, 95)),
      slowestMs: round1(row.durations[row.durations.length - 1] || 0)
    };
  });
  routes.sort(function (a, b) { return b.count - a.count || (a.path < b.path ? -1 : 1); });

  var unmatchedList = Object.keys(unmatchedPaths).sort().map(function (p) {
    return { path: p, count: unmatchedPaths[p] };
  });

  return { total: spans.length, routes: routes, unmatchedCount: unmatchedCount, unmatchedPaths: unmatchedList };
}

function handlerText(handler) {
  if (!handler || !handler.found) return "handler unresolved";
  var where = handler.file || "?";
  if (handler.line) where += ":" + handler.line;
  return (handler.name || "?") + " — " + where;
}

/** Human-readable summary, counts first, then one line per route. */
function formatSummary(report, serviceName) {
  var lines = [];
  if (report.total === 0) {
    return "No requests observed for " + serviceName + ".";
  }
  lines.push(report.total + " request" + (report.total === 1 ? "" : "s") + " observed for " + serviceName + ":");
  report.routes.forEach(function (r) {
    var line = r.method + " " + r.path + " — " + r.count + " request" + (r.count === 1 ? "" : "s") +
      ", " + r.errorRate + "% errors, avg " + r.avgMs + "ms, p50 " + r.p50Ms + "ms, p95 " + r.p95Ms + "ms, slowest " + r.slowestMs + "ms";
    if (!r.unmatched) line += " [" + handlerText(r.handler) + (r.confidence ? ", " + r.confidence : "") + "]";
    lines.push(line);
  });
  if (report.unmatchedCount > 0) {
    lines.push(report.unmatchedCount + " request" + (report.unmatchedCount === 1 ? "" : "s") +
      " matched no route in the static map — static assets or unmapped routes.");
  }
  return lines.join("\n");
}

function writeObserveMd(outDir, report, serviceName) {
  var lines = [];
  lines.push("# Observe: " + serviceName);
  lines.push("");
  lines.push("Runtime observation, correlated to the static system map. Each span is one HTTP");
  lines.push("request; the handler and steps come from SYSTEM.md in this same folder.");
  lines.push("");
  if (report.total === 0) {
    lines.push("No requests observed.");
  } else {
    lines.push(report.total + " requests observed.");
    lines.push("");
    lines.push("| Route | Requests | Errors | Avg | p50 | p95 | Slowest | Handler |");
    lines.push("|---|---|---|---|---|---|---|---|");
    report.routes.forEach(function (r) {
      lines.push("| " + r.method + " " + r.path + " | " + r.count + " | " + r.errorRate + "% | " +
        r.avgMs + "ms | " + r.p50Ms + "ms | " + r.p95Ms + "ms | " + r.slowestMs + "ms | " +
        (r.unmatched ? "unmatched" : handlerText(r.handler)) + " |");
    });
    if (report.unmatchedPaths.length) {
      lines.push("");
      lines.push("Unmatched paths (no route in the static map):");
      lines.push("");
      report.unmatchedPaths.forEach(function (u) {
        lines.push("- " + u.path + " (" + u.count + ")");
      });
    }
  }
  lines.push("");
  lines.push("Raw spans: `traces.json` (OTel-shaped, one span per request). Static map: `SYSTEM.md`.");
  fs.writeFileSync(path.join(outDir, "OBSERVE.md"), lines.join("\n"), "utf8");
  return path.join(outDir, "OBSERVE.md");
}

module.exports = {
  loadSpans: loadSpans,
  rootSpans: rootSpans,
  matchFlow: matchFlow,
  aggregate: aggregate,
  formatSummary: formatSummary,
  writeObserveMd: writeObserveMd
};
