# Semantic clusters — what this codebase is made of

A folder tree says where files live. It does not say what belongs together. `--clusters`
answers the second question: files are grouped by the imports, page loads and stylesheet
links between them, then the groups are named and their couplings are counted.

```sh
wavi src docs/architecture.mmd --clusters
# writes docs/architecture-clusters.mmd
#        docs/architecture-clusters.md
#        docs/architecture-clusters.json
```

`--check` compares the diagram and the Markdown too, so the clustering is a committed,
CI-verifiable artifact like the rest of WAVI.

## What you get

- **Clusters**, each with a name, a role, its files, its hub, and a cohesion score
  (internal edges ÷ all edges touching it).
- **Couplings**: which clusters depend on which, with the number and kind of edges
  (`4 imports`, `1 loads stylesheet`).
- **Shared services**: files imported by several clusters (at least three, and at least 40% of
  them once there are more than seven). These are the coupling points: change one and several
  parts of the app move.
- **Entry points**: files nothing imports. The roots of the dependency graph.
- **Outliers**: files with no import in either direction, plus any cluster that is only one file.
- **Cycles**: strongly connected components of the import graph.
- **Folder vs cluster**: clusters that cross a folder boundary. This is the finding: the
  folder tree stops explaining the code there.

## How the split is computed

1. Classes are collapsed to one node per file, exactly as the architecture view does.
   Member-to-member edges are lifted to their owning files; `composition` is not an edge.
2. Edges are made undirected and weighted by count. Parallel imports add weight.
3. Edges touching the most-imported 15% of files count 0.1 instead of 1 while grouping, so a
   `utils.js` or a base class cannot glue unrelated modules into one cluster. Damping affects
   the split only; couplings, cohesion and the shared list use the real counts.
4. Communities are found with modularity optimisation (Louvain: local moving, aggregation,
   repeat) until the split stops improving.
5. Every community is split into connected components. A community whose members cannot
   reach each other is not a module, whatever the maths says.
6. A file that ends up alone is folded into the group it links to most. Pairs are kept: a
   module and its test, or `canonical.js` and `stableId.js`, are real units. Files with no
   links at all stay as outliers, not as fake groups.

The result is deterministic. Nodes are visited in sorted path order, ties go to the smaller
label, and community labels are canonicalised to their smallest member. Reversing the input
does not change the output; there is a test for it. Nothing machine-specific (absolute path,
branch, timestamp) is written to the Markdown.

## How clusters are named

A name has to be earned from the code:

1. A word used by at least half of the files wins. Folder segments count first (where
   the code lives), and only folder segments — a name is not taken from a filename that
   happens to be common. Shallow folders win ties, so `parsers` beats `parsers/javascript`.
2. Otherwise the cluster is named by its dominant role (`Tests`, `Data access`, `Server API`,
   `UI`, `Styles`, `Pages`, `Tooling`, `Configuration`).
3. A group of eight or more files with no shared folder is named `Application core`: naming it
   after whichever file has the most internal edges (`Database`) would be a guess.
4. Otherwise by its hub file, humanised: `mcpServer.js` → `MCP server`.

Two clusters with the same name are disambiguated by their hub: `Parsers · JavaScript` and
`Parsers · CSS`. A numeric suffix is only a last resort.

Roles come from the path first (`*.test.js`, `migrations/`, `*.css`, `*.html`, `db/`,
`routes/`), then from the file's parsed behaviour (`route` or `network` → server API,
`component` or `hook` → UI). One exception: a folder named `api/`, `routes/`,
`controllers/` or `middleware/` earns `Server API` only when a file in it handles requests
— a `route` or `network` capability. A folder name alone is not a server: a browser
library's `api/forms.js` is not a server, and the cluster is named from the folder (`API`)
instead of claiming one. `server/` on its own is a server signal.

## Overrides: when the split is wrong

The automatic split is a first guess. Manual regrouping lives in `wavi.config.json` under
`clusters.overrides` (resolved from the analysed folder, then the working directory, or
`--config`):

```json
{
  "clusters": {
    "overrides": [
      { "name": "Checkout", "include": ["src/checkout/**", "src/cart/**"] },
      { "from": "Server API", "name": "HTTP routes" },
      { "from": "Application core", "include": ["src/admin/**"] }
    ]
  }
}
```

- An override with `include` carves the matching files into a NEW cluster with that `name`.
  Globs use the same matcher as `--rules` (`src/**`, `**/test.js`, `*.js`); `exclude` keeps
  files out of the move.
- An override with only `from` + `name` renames the cluster whose auto name is `from` (the
  name in `<name>-clusters.md`) and moves nothing.
- An override with `from` + `include` moves the matching files INTO the cluster named `from`.
- Overrides apply in order and a file claimed by an earlier override stays there.
- A bad override (not an object, no name or target, a non-array `include`) and an override
  that matches nothing are warnings on stderr, not failures — a wrong override must not break
  the run. A `from` that names no cluster warns the same way.

Overrides are applied before any cluster record is built, so cohesion, couplings, shared
services, entry points and folder spans are all computed from the overridden membership. The
report marks every touched cluster `[override]` (in the summary table and the section title),
the Markdown intro states how many overrides applied, and `<name>-clusters.json` records them
under `overrides` (`applied`, `warnings`) with each cluster's `source` (`auto` or `override`).

## Reading the Markdown

The summary table is the map: size, role, cohesion, and how many clusters each one depends on
and is used by. A low cohesion (below ~0.3) means the group is mostly held together by
outgoing edges; treat its name as a hint, not a fact.

The cluster sections give the evidence: the hub, the three strongest internal edges, the
couplings, and every member file. The sections after that are the exceptions that are usually
more interesting than the groups: shared files, entry points, outliers, cycles, folder spans.

## Limits

This is an import-graph view, not a runtime view. It knows what files reference each other;
it does not yet know routes, tables, cache keys, queues or environment variables. Those are
the typed nodes the next layer adds, and this clustering is the navigation that will hold them.

Known limits today:

- **Hubs are dampened, not removed.** Edges touching the most-imported 15% of files count 0.1
  while grouping. That stops `utils.js` from swallowing the app, but it can also leave a real
  module split in two. Cohesion in the summary table is the tell: a low value means the group
  is mostly held together by its outgoing edges.
- **Names are heuristic.** They are derived, not curated. A cluster named after its hub is a
  guess about its purpose; the evidence below the name is not. When the split is wrong, the
  escape hatch is `clusters.overrides` in `wavi.config.json` (see above); the report marks
  touched clusters `[override]`.
- **One level.** The split is the strongest modularity level, with singletons folded. A
  coarse/fine hierarchy is a natural next step, not a promise.

## Why not just use the folder tree?

Because the interesting architectural mistakes are exactly where the folder tree and the
imports disagree: a `utils/db.js` that is really the data layer, a `lib/` that holds three
unrelated modules, a test that imports production code across a boundary. The
`Folder vs cluster` section exists to surface that, and the shared-files table shows what is
secretly global.
