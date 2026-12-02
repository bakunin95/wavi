# Observability: competing with Dynatrace where it matters

The ambition: a developer observability platform where you open any GitHub
repository, automatically understand its architecture, run it, instrument it
and observe its actual behaviour — down to the file and function. Dynatrace
for understanding and debugging an application's internals.

The honest version of "competing 100%": literal parity with all of Dynatrace
— infrastructure and Kubernetes monitoring, enterprise scale, real-user and
synthetic monitoring, Davis AI, SaaS multi-tenancy — is not a credible target
for a small open-source tool. The winnable fight is **developer-inner-loop
observability**: zero setup, repo-first, code-level. Dynatrace has no
structural understanding of the code. WAVI's static side is the moat, and the
join — static graph plus runtime traces correlated to source — is the product.

## The two kinds of intelligence

| Static code intelligence | Runtime observability |
|---|---|
| Imports, module dependencies | Actual calls, request traces |
| Code complexity, dead code | Execution latency, runtime exceptions |
| Architectural boundaries | Resource consumption |
| Potential impact | Actual blast radius |

You want both, connected: click a slow `DELETE /:id` and drill down into the
actual `deleteTodo()` in source. That is what the phases below build toward.

## Phase 1 — `wavi observe` (shipped)

Run an Express app with the span emitter preloaded, correlate every request
to the static route flows, report per-route health:

```bash
wavi observe ./my-shop --port 3000
# 6 requests observed for my-shop:
# GET /api/todos — 2 requests, 0% errors, avg 8.7ms, p50 4ms, p95 13.4ms [inline — server/routes/todos.js:27, static]
# GET /nonexistent — 1 request, 0% errors, avg 4.4ms [unmatched]
```

The app runs exactly as `npm start` would; wavi only adds the preload and
watches the spans file. Ctrl-C stops observing and prints the summary. The
output dir (`<app>/wavi-observe` by default) holds the static map
(`SYSTEM.md`, …) plus `traces.json` (one OTel-shaped span per request) and
`OBSERVE.md` (the per-route table). A request whose path matches no flow is
reported as unmatched, not dropped.

**Why a hand-rolled emitter instead of the OpenTelemetry SDK:** the SDK plus
auto-instrumentations costs 189 packages / 69 MB (measured Dec 1, 2026) —
three times WAVI's whole slimmed install. Making it a runtime dependency
would undo the npm-publish work. So the emitter (`src/lib/observe/setup.cjs`)
is minimal and dependency-free, but the spans it writes ARE
OpenTelemetry-shaped (traceId/spanId, `SERVER` kind, `http.request.method`,
`url.path`, `http.response.status_code`, `service.name`), so a real
Collector/Tempo can consume `traces.json` later, and the SDK can replace the
emitter without changing the span format or the aggregator.

**Limits of phase 1:** one span per HTTP request at the server level (no
framework, DB or Redis client spans yet, no exception events — a 5xx sets the
span status to `ERROR`); HTTP only; the entry is resolved from
`scripts.start`, `package.json` `main`, or the conventional names; `--port`
only works if the app reads `PORT`.

## Phase 2 — Traces, problems, metrics

Trace store and queries (`wavi traces`: slow requests, exceptions with stack
→ file:line), Problems (latency/error anomaly against a baseline),
per-route metrics (throughput, latency percentiles, error rate, trends).

## Phase 3 — Live topology in the explorer

Health on the graph, request volume/latency on the edges, span → source
drill-down. The explorer's Architecture mode becomes the Smartscape view.

## Phase 4 — Broaden and persist

More stacks (Next.js, Fastify), the real OTel SDK + Collector for
instrumentation, Tempo/Prometheus for persistence, dashboards (Grafana).

## What is deliberately not chased

Infrastructure/Kubernetes monitoring, real-user and synthetic monitoring,
enterprise AI root cause. If WAVI ever grows those, it will be because the
developer loop demanded them, not because Dynatrace has them.

## Parity matrix (where things stand)

| Dynatrace capability | WAVI status |
|---|---|
| Topology (Smartscape) | Static topology now (`wavi map`, explorer); live health in phase 3 |
| Service flow | Static flows now (route → handler → store/external); latency per stage in phase 2 |
| Distributed traces (PurePath) | One span per request now (`wavi observe`); full tracing in phase 2 |
| Problems / Davis AI | Static diagnostics now (`wavi diagnose`); runtime anomaly in phase 2 |
| Metrics / dashboards | Per-route health now; dashboards in phase 4 |
| Infra, K8s, RUM, synthetic | Not chasing |
