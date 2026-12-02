# Diagnostics: `wavi diagnose`

The first slice of the code-intelligence vision. Where the rules engine checks
the architecture *you* declared (`wavi --rules`), `diagnose` finds the problems
the graph itself reveals — no rules file needed. It computes everything from
the `wavi-graph.json` the normal run already builds, so there is no new
extraction to trust: if the graph is right, the diagnosis is right.

```bash
wavi diagnose ./my-app
# 6 diagnostics in 57 files: 0 errors, 3 warnings, 3 info.
# WARNING coupling app.js — app.js references 11 files (max 10) — high coupling
# INFO cohesion controllers/api.js — controllers/api.js mixes 4 responsibilities (env, external, network, timer)
```

`wavi diagnose` analyses the folder into a temp dir (nothing is written into
your repo). `wavi diagnose --graph wavi-graph.json` diagnoses a graph you
already generated, without re-analysing — the mode CI and the MCP server use.
`--json` prints the report as JSON. Exit code is 1 when any error-severity
diagnostic (a cycle) is found, 0 otherwise.

## The kinds

| Kind | Severity | What it means |
|---|---|---|
| `cycle` | error | Files referencing each other in a circle. Same detector as `wavi --rules` (`noCycles`), so a cycle means the same thing in both places. |
| `god` | warning | One file doing many unrelated things: at least 30 members across at least 3 distinct behavioural responsibilities. |
| `hub` | info | At least 5 files depend on this one. A hub is load-bearing, not wrong — but worth knowing before you touch it. |
| `coupling` | warning | One file references at least 10 others. |
| `orphan` | warning | A file with no references in either direction: nothing uses it, it uses nothing. |
| `unreferenced` | warning | A file nobody imports, that does import others. Dead weight unless it is an entry point. |
| `cohesion` | info | One file mixes at least 4 behavioural responsibilities, even when it is small. The small-file twin of `god`. |

A "responsibility" is a behavioural capability kind on the file node —
`route`, `db`, `cache`, `external`, `network`, `storage`, `event`, `hook`,
`component`, `render`, `env`, `timer`, `navigation`, `dialog`, `form`,
`media`, `mount`. Bookkeeping kinds (`export`, `module`, `object`,
`selector`, `token`, `stylesheet`, `orphan`, `htmlTag`, …) do not count:
a file full of constants is big, not god-like.

Diagnostic ids are stable (`god:controllers/api.js`, `cycle:a.js|b.js`), so
they can be baselined the way rules violations can.

## Thresholds

Defaults are tuned on real codebases (WAVI itself, the fixture shop,
hackathon-starter): the biggest files there top out around 38 members, the
most-imported file has 7 importers. Every threshold is an option to
`diagnose()` in `src/lib/diagnostics.js` — a team tunes them to its codebase
instead of living with one project's idea of "too big":

- `godMembers: 30`, `godKinds: 3`
- `hubFanIn: 5`
- `couplingFanOut: 10`
- `cohesionKinds: 4`

## What it knows, and what it does not

**Entry points are a heuristic.** A static graph cannot prove a file is the
runtime entry point, so `bin/` files, pages (HTML), and conventionally-named
mains (`server`, `app`, `main`, `index`, `cli`, `worker`, `electron-main`,
`preload`) are treated as entries and never flagged unreferenced or orphan.
The blind spot is real both ways: a genuinely dead file called `app.js`
will be missed, and a real entry point with an unusual name will be flagged —
the message says so, and the hit is a prompt to check, not a verdict.

**The diagnosis is only as complete as the analysed folder.** Files that are
only used by code outside the analysed folder read as unreferenced — for
example, diagnosing `src/` alone flags files whose only caller is the
extensionless `bin/wavi` entry script (the analyser scans by extension, so
`bin/wavi` itself is not a node). The same applies to files referenced only
by unscanned templates (`.pug`, `.ejs` views are not in the graph): a script
bundle loaded only from a Pug layout reads as orphan. Diagnose the app root,
and read orphan/unreferenced hits with that in mind.

**Not in this slice.** Member-level dead code (which *export* is unused)
needs a call graph, not a file graph. Layer violations are already covered
by `wavi --rules` (`forbid` globs). Runtime health — actual calls, latency,
exceptions — needs instrumentation data; that is the observability half of
the vision, and it is not static analysis.
