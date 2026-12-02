# WAVI: architecture documentation for web codebases

WAVI reads a Node.js web application (JavaScript, TypeScript, JSX/TSX, HTML, CSS) and writes a Mermaid class diagram plus an architecture report: the files, how they reference each other, what each file contains, and what it does. The diagram and the report are plain text, so they live in your repository next to the code and are reviewed like any other change.

WAVI reads static code. It does not run your application.

The diagram answers "what is here and what contains what". The report answers "where does this page navigate, what does this script call, and which pages does this stylesheet style". See [docs/SEMANTICS.md](docs/SEMANTICS.md) for the exact per-language contract, the edge legend and what WAVI deliberately ignores.

Use it in two ways:

- **Generate** a diagram locally with the CLI.
- **Enforce** it in CI with `--check` (or the GitHub Action in [docs/ci.md](docs/ci.md)): the build fails when the committed diagram no longer matches the code.

## Installation

Requires Node.js 20.19+ or 22.12+. The JavaScript and TypeScript parser uses oxc-parser's native binding, which needs those versions (CI pins Node 22).

```bash
npm install -g wavi
```

## Quick start

```bash
# write docs/architecture.mmd and docs/architecture-report.md, plus data.json,
# relations.json, wavi-graph.json and recommendation.md next to them
wavi src docs/architecture.mmd

# exit with code 1 if docs/architecture.mmd no longer matches the code (writes nothing)
wavi src docs/architecture.mmd --check
```

Commit `docs/architecture.mmd`. Then add the GitHub Action from [docs/ci.md](docs/ci.md) so CI runs the same `--check`.

## Command line

```bash
wavi <folder> [output] [options]
```

- `<folder>` is the root of the code to analyze.
- `[output]` is the diagram path. If it has no extension it is treated as a folder and `wavi.mmd` is written inside it. The diagram is always written as `.mmd`; an `.svg` path is accepted and the matching `.mmd` is written next to it.

### Options

- `--output`, `-o <path>`: output path (overrides the positional argument)
- `--config <path>`: path to `wavi.config.json` (default: `wavi.config.json` in the analyzed folder, then in the current folder)
- `--extensions <list>`: comma-separated extensions to scan, e.g. `--extensions=js,ts,html,css` (default: `js,ts,tsx,jsx,html,css`)
- `--check`: do not write the diagram; exit with code 1 if the committed `.mmd` differs from the generated one
- `--json`: write `data.json` and `relations.json` (written by default; there is no flag to turn it off)
- `--json-index`: write `wavi-graph.json`, a compact nodes/edges file (written by default)
- `--recommendations`: write `recommendation.md` with static suggestions; needs `--json-index` (written by default)
- `--no-detail`: draw files and classes as boxes without properties and methods. The default draws every recorded member and behavioural fact. A committed `.mmd` made with `--no-detail` must be checked with `--no-detail` too.
- `--overview`: also write `<name>-overview.mmd`, a flowchart with one node per file, files grouped in nested `subgraph`s by folder, edges labelled in plain English (`imports`, `loads script`, `links to`, `styles`). Each node takes the shape of what it is — a database is a cylinder, a cache a stadium, a parser a parallelogram, everything else a plain box — and its colour marks the file type (blue script, green page, violet style, amber data). The node shows the file path, what the file is or does (its most concrete behaviour, else its role or type), then its functions and properties under plain `functions:` / `properties:` labels — and a click link to the file on GitHub when the analysed folder is inside a git repo. GitHub links point at `--git-ref` (default: the repo's default branch), never at the checked-out branch, so a local run and CI produce the same links. `--check` checks this file too. The old `<name>-architecture.mmd` is still written as a deprecated alias, and `--architecture` still works as a flag alias.
- `--overview-md`: also write `<name>-overview.md`, the same view as Markdown — one section per file, then the edges in plain English. Renders on GitHub with no diagram library, no browser, no SVG. Works without `--overview`, and `--check` checks it too. The old `<name>-architecture.md` is still written as a deprecated alias.
- `--architecture-detail <low|medium|high>`: how much each file shows in the architecture view (diagram and Markdown). `low`: file + what it is or does. `medium` (default): + labelled functions and properties, 8 per section, then `+N more`. `high`: + all functions and properties, labelled, no cap.
- `--clusters`: also write `<name>-clusters.mmd`, `<name>-clusters.md` and `<name>-clusters.json` — files grouped by what imports what instead of by folder, with cluster couplings, shared services, entry points, outliers, cycles and folder spans. Grouping is deterministic; `--check` checks the diagram and the Markdown.
- `--git-ref <ref>`: branch or ref for the GitHub links in the architecture view (e.g. `master`). Default: the repo's default branch from `refs/remotes/origin/HEAD`; no links when it cannot be resolved.
- `--text`: also write a plain-text `.txt` with the folder tree, classes, members and relations
- `--rules <file>`: check the generated graph against architecture rules (`forbid` / `noCycles` / `maxFanOut`); exit 1 on violations. See "Semantic diff and rules" below.
- `--baseline <file>`: waive known violations by stable id; stale waivers are reported instead of silently kept
- `--sarif <file>`: also write violations as SARIF 2.1.0 for PR annotations
- `--no-report`: do not write `<name>-report.md`
- `--by-folder`: also write one `.mmd` per folder into `<name>-folders/` (for `architecture.mmd`, that is `architecture-folders/`). Each diagram holds the classes of one folder plus their direct neighbours in other folders. A folder with more than 40 classes is split into communities of files that import each other (`<folder>__<hub file>.mmd`, with `rest` for small leftovers and `index` for barrel files). Communities are found by modularity, so they show themes, not directories. Use these for large codebases; the single diagram stays the one to check in CI.
- `--html`: also write a standalone `.html` page that draws the Mermaid text in the browser (Mermaid is vendored next to the page as `mermaid.min.js`, so the viewer works offline) and shows the source below it
- `--no-svg`: do not render the `.svg` (needs Chrome via mermaid-cli; see [docs/MERMAID_FORMAT.md](docs/MERMAID_FORMAT.md#optional-image-export))
- `--no-cache`: ignore the file cache and parse every file
- `--progress`: show parsing progress
- `-g`, `--dashboard`: start the desktop dashboard (requires Electron); add `--web` to run only the web server
- `--help`, `-h`: show help

`--dot` and `--mermaid` are accepted for compatibility and do nothing.

## Output

For `wavi src docs/architecture.mmd`:

- `architecture.mmd`: the Mermaid `classDiagram`. This is the file to commit and to check in CI.
- `architecture-architecture.mmd`: the Mermaid `flowchart` (only with `--architecture`). One node per file, grouped by folder — the readable-at-a-glance view. Every node and edge comes from the same parsed model as the class diagram, so it cannot invent a file or a link.
- `architecture-architecture.md`: the same view as Markdown (only with `--architecture-md`). One section per file, grouped by folder, then the edges in plain English — readable on GitHub with no diagram library.
- `architecture-clusters.mmd`, `architecture-clusters.md`, `architecture-clusters.json`: files grouped by their imports rather than their folders, with named clusters, couplings, shared services, entry points and cycles (only with `--clusters`). See [docs/CLUSTERS.md](docs/CLUSTERS.md).
- `architecture-report.md`: the behavioural view: pages and navigation, script side effects, stylesheet reach, design tokens, orphan files.
- `data.json`: the model as a tree: `{ root, relations }`, where `root` holds `folders`, `files` and `members`.
- `relations.json`: the relations as a flat list of edges.
- `wavi-graph.json`: nodes and edges for other tools, including each file's `capabilities` and a `summary`.
- `recommendation.md`: static suggestions about the code.

If mermaid-cli is installed (`npm install @mermaid-js/mermaid-cli`) and Chrome is available for Puppeteer (`npx puppeteer browsers install chrome`), an `.svg` is rendered from the `.mmd` as well. See [docs/MERMAID_FORMAT.md](docs/MERMAID_FORMAT.md#optional-image-export).

Paths in the diagram are relative to the analyzed folder, so the same code produces the same diagram on every machine.

## Reading the diagram

- A **file box** is named by its path. Inside it, behavioural facts come first (`event click — button#save`, `network POST — /api/users`), then the properties and methods the file declares.
- A **unit box** is something inside a file: an HTML element with children, a non-empty CSS rule, a JS scope, function, class or object literal.
- **Arrows** are typed: `composition` (contains), `jsImport`, `renders`, `htmlToJs`, `htmlToCss`, `navigatesTo`, `submitsTo`, `styles`. The legend is in [docs/SEMANTICS.md](docs/SEMANTICS.md#edge-legend).
- **Noise is removed on purpose**: `html`, `head` and `body` are not drawn; empty CSS rules are not drawn; anchors are edges, not duplicate properties.

The report next to the diagram is the place to read *behaviour*: a script with no observable side effects says "declarations only", and each fact points to the line that produced it.

## Overview

The class diagram is exhaustive — every file and every unit inside it — which makes it the right file to commit and check, and the wrong thing to read at a glance on a large codebase. `--overview` writes a second diagram for reading:

```bash
wavi src docs/architecture.mmd --overview
```

It is a `flowchart LR` with one node per file, grouped in nested subgraphs by folder, edges in plain English. Each node takes the shape of what it is — a database is a cylinder, a cache a stadium, a parser a parallelogram, everything else a plain box — and its colour marks the file type (blue script, green page, violet style, amber data), so the diagram reads like a system instead of a textbook: the file path, what the file is or does (its most concrete behaviour — "dialog alert — This is bar.js", "navigation b.html — internal page" — else its role or file type), then its functions and properties under plain `functions:` / `properties:` labels. How much each node shows is the detail level (`--overview-detail low|medium|high`): `low` is file + what it is; `medium` (default) lists functions and properties, 8 per section, then `+N more`; `high` lists them all, labelled, no cap. The class diagram stays the exhaustive view — everything is listed there. It runs left-to-right so the pages sit in a column on the left and the assets in columns on the right, instead of a tall top-to-bottom diagram that is mostly empty air. When the analysed folder is inside a git repository with a GitHub remote, each node is a click link to that file on GitHub, pointing at `--git-ref` (default: the repo's default branch), never at the checked-out branch. Member-to-member edges are lifted to their owning files and de-duplicated; `composition` edges never appear as edges, because the composed members are listed on the file's own node. The old `--architecture` flag and `<name>-architecture.mmd` filename still work as deprecated aliases.

The same view renders as Markdown with `--overview-md` — one section per file, grouped by folder, then the edges in plain English — so it reads on GitHub with no diagram library, no browser, no SVG, and diffs like any other Markdown file:

```bash
wavi src docs/architecture.mmd --overview-md
# writes docs/architecture-overview.md
```

Use the class diagram to prove the structure, and the overview to explain it. Both are generated from the same model, and `--check` verifies both, so neither can drift from the code — or from each other.

## Semantic clusters

Folders are a filing convention; imports are the architecture. `--clusters` groups files by what references what, names each group, and counts the edges between groups:

```bash
wavi src docs/architecture.mmd --clusters
# writes docs/architecture-clusters.mmd, .md and .json
```

The report starts with a summary table (files, role, cohesion, couplings), then one section per cluster with its hub, its strongest internal edges, its dependencies and every member file. After that come the parts that are usually more interesting than the groups: **shared services** (files imported by many clusters), **entry points**, **outliers**, **cycles**, and clusters that span a folder boundary.

Communities come from modularity optimisation over the import graph, with edges into the most-imported files down-weighted, split into connected parts, and one-file communities folded into the group they link to. Naming is derived, not invented: a word must be shared by half of the files, otherwise the cluster is named by its role (`Tests`, `Data access`, `Server API`), by its hub file, or — for a large mixed group — `Application core`. A folder named `api/` alone does not earn `Server API`: the files in it must handle requests (a route or network capability) or live under `server/`. When the split is wrong anyway, `clusters.overrides` in `wavi.config.json` regroups or renames clusters — the report marks those `[override]`. The output is deterministic and `--check` verifies it. See [docs/CLUSTERS.md](docs/CLUSTERS.md) for the rules and the honest limits.

The dashboard shows the same clusters in its **Clusters** tab: a summary table (files, role, cohesion, depends-on, used-by, with `[override]` on regrouped clusters), the cluster diagram, and the full `clusters.md` report. The tab appears whenever the analysed project was run with `--clusters`; the dashboard analysis run passes it automatically. The dashboard page loads nothing from the network — Mermaid, vis-network and marked are vendored under `dashboard/public/vendor/` and the `--html` viewer ships its own copy of Mermaid next to the page, so it works offline too.

## Semantic diff and rules

A diagram is cheap; a check that stops architecture from drifting is the point. `wavi-graph.json` carries stable ids (`file:src/pages/home.js`, not positional numbers), so two graphs can be compared:

```bash
wavi diff old-graph.json new-graph.json
# 8 architecture changes: 3 file(s) added, 0 removed, 5 edge(s) added, ...
# + file lib/rules.js
# + lib/canonical.js imports lib/stableId.js
```

And rules fail CI when the architecture breaks a promise:

```bash
wavi src docs/architecture.mmd --rules wavi-rules.json --baseline wavi-baseline.json --sarif wavi.sarif
```

`wavi-rules.json` supports `forbid` (glob pairs, e.g. pages must not import server code), `noCycles`, and `maxFanOut`; the baseline waives known violations by stable id, and stale waivers are reported instead of silently kept. See `docs/DIFF_AND_RULES.md`.

## MCP server and the brief

The graph is also for agents. `wavi mcp` serves it over stdio — no hosting, no network, answers only from the graph:

```bash
wavi mcp docs/wavi-graph.json
# tools: get_file_context, get_dependents, get_routes, get_impact, check_rules
```

And `wavi brief` generates an `AGENTS.md` from the graph (counts, hubs, routes, the checks that must stay green) so a fresh agent starts from ground truth instead of re-reading the tree. The graph's shape is pinned by `docs/wavi-graph.schema.json` (`schemaVersion: 1`). See `docs/MCP.md`.

## System map

The file graph answers "what is in the repo?". `wavi map` answers "how does this thing work?" — routes resolved to handlers, handlers walked into services, Prisma calls into tables, Redis keys into a cache table, with the risks the static graph can prove (a flow that mutates a table without invalidating the key that caches it, an admin route with no auth, an orphan table):

```bash
wavi map ./my-shop
# System map: 8 routes, 5 tables, 3 cache keys, 5 risks.
```

It writes `SYSTEM.md` (what the app does, top flows, caching, boundaries, risks, change impact), `system.mmd` (runtime map), `data.mmd` (ER diagram from the schema), `cache.md`, `impact.md`, and `system-graph.json` — a typed graph (routes, handlers, services, tables, columns, cache keys, external services, env vars, pages, auth boundaries) the dashboard and MCP consume as a substrate. Vertical slice today: Express + Prisma + Redis (+ React pages). See `docs/SYSTEM_MAP.md`.

## Diagnostics

`wavi diagnose` finds the problems the graph itself reveals — god modules, hubs, orphan and unreferenced files, high coupling, low cohesion, cycles — with no rules file needed. It is the static-health half of the code-intelligence vision (the runtime half needs instrumentation, not static analysis):

```bash
wavi diagnose ./my-app
# 6 diagnostics in 57 files: 0 errors, 3 warnings, 3 info.
```

`--graph wavi-graph.json` diagnoses an existing graph without re-analysing; `--json` prints the report as JSON; the exit code is 1 when a cycle is found. See `docs/DIAGNOSTICS.md`.

## Observability

`wavi observe` is the runtime half: it runs your Express app with a span emitter preloaded, correlates every request to the static route flows, and reports per-route health — the first step toward Dynatrace-style observability that is joined to the code, not just the infrastructure:

```bash
wavi observe ./my-shop --port 3000
# 6 requests observed for my-shop:
# GET /api/todos — 2 requests, 0% errors, avg 8.7ms, p50 4ms, p95 13.4ms [inline — server/routes/todos.js:27, static]
```

Ctrl-C stops observing and prints the summary; the output dir holds the static map plus `traces.json` (OTel-shaped spans) and `OBSERVE.md`. See `docs/OBSERVABILITY.md` for the phased plan and the honest parity picture.

## Configuration file

Add a `wavi.config.json` to your project root, or pass one with `--config`:

```json
{
  "extensions": ["js", "ts", "tsx", "html", "css"],
  "excludeDirs": ["node_modules", "dist", "vendor"],
  "includeNodeModules": false
}
```

- **extensions**: file extensions to scan (default: `["js", "ts", "tsx", "html", "css"]`). `--extensions` overrides this.
- **excludeDirs**: directory names to skip (default: `["node_modules"]`)
- **includeNodeModules**: if `true`, do not skip `node_modules` (default: `false`)

## Cache

WAVI keeps a content-hash cache and a model snapshot in `.wavi/` inside the analyzed folder. Unchanged files are not parsed again, and when nothing has changed the previous result is reused. Add `.wavi/` to your `.gitignore` — the cache is a local speed-up, not something to commit; a run without it just parses everything and rebuilds it. Use `--no-cache` to force a full run.

## Examples

The repository includes three kinds of example.

**The sample site** in `es5/example/website_example` (HTML, CSS and JavaScript). The viewer below shows its diagram:

```bash
npm run example
```

This writes the results to `es5/example/result/`: `example.mmd` (the diagram to commit), `example-architecture.mmd` and `example-architecture.md` (the readable view, with GitHub links to the default branch), `example-report.md` (what the pages and scripts do), and the JSON files (`data.json`, `relations.json`, `wavi-graph.json`, `recommendation.md`). Add `--html` for a viewer page you can open in a browser to pan and zoom the diagram. A screenshot of the viewer:

![The sample site, drawn by WAVI](docs/images/example.png)

**Library examples** in [examples/libraries](examples/libraries/README.md): eight small, popular packages (ms, semver, uuid, nanoid, dayjs, chalk, minimist, debug), each with its own viewer page.

**Feature samples**: [examples/typescript_example](examples/typescript_example) (TypeScript modules) and [examples/html_form_example](examples/html_form_example) (links, forms, inputs and buttons).

Each example folder can be regenerated with `node bin/wavi <folder> <output>.mmd --html`. Add `--text` for a plain-text tree and `--by-folder` for one diagram per folder.

## Plugins

Parsers for additional file types can be added with a plugin. List the plugin modules in `plugins` in `wavi.config.json`:

```json
{
  "extensions": ["js", "html", "css", "vue"],
  "plugins": ["./tools/vue-plugin.js"]
}
```

Relative paths are resolved from the config file's folder. Package names (for example `wavi-plugin-vue`) are loaded as normal Node modules. A plugin exports:

- `name`: the parser name
- `extensions`: the file extensions it handles (these must also be listed in `extensions`)
- `parse(entry, api)`: called for each matching file. `entry` is the file's class entry (`name` is the normalized file path, `key` its id). `api` has:
  - `addClass(cls)`: adds a class and returns its key. A class needs `name`, `fill`, `type`, `cluster`, `is_global`, `properties` and `methods`.
  - `addRelation({ from, to, relationship })`: adds an edge between two keys.
  - `getClass(key)` and `getClasses()`: read the model.

If a plugin cannot be loaded, WAVI prints a warning and continues without it.

## Contributing

Issues and pull requests are welcome. Run the tests with `npm test`.

**Code style:** file names and exported functions use camelCase; legacy class names use PascalCase until refactored.

## License

MIT License. Copyright (c) 2014 Bakunin95. See the license text below.

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
