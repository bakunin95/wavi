# Semantic diff and architecture rules — the guardrail

A diagram is cheap. What is scarce is a diagram that is provably current and
a check that stops architecture from drifting while code changes fast. That
is what this page is about: stable ids (so two runs can be compared), a
semantic diff (so a PR says what changed, in plain English), and rules (so CI
fails when the architecture breaks a promise).

## Stable ids

`wavi-graph.json` is the machine-readable graph: `{ schemaVersion: 1, nodes, edges }`.
Every node and edge has a stable string id derived from what it *is*, not from
its position in the output:

- file node: `file:<relative path>` — e.g. `file:src/pages/home.js`
- member: `file:<path>#<type>:<name>` — e.g. `file:src/db.js#function:query`
- edge: `<from id> > <to id> : <relationship> [: <label>]`

Add a file, delete one, reorder the code — the ids of everything else stay
the same. Two identical members in one file get a deterministic `~2`, `~3`
suffix in sorted order. The old positional numbers survive as `key` on each
node for readers that used them; nothing in-repo depends on them.

Old graphs (numeric ids) still work as diff inputs: their ids are recomputed
from file/name/type on load.

## Semantic diff

```bash
wavi diff <old-graph.json> <new-graph.json> [--json]
```

Compares two `wavi-graph.json` files and reports, in plain English:

- files added / removed
- edges added / removed ("`a.html` links to `b.html`", "`app.js` imports `db.js`")
- behaviour changes on files present in both ("`b.html` now network GET
  `/api/new`", "`app.js` no longer storage localStorage:cart")

A capability moving lines is not a change. Exit code is always 0 — a diff is
information, not a verdict. `--json` prints the same diff as structured data
for a PR bot or an agent.

Typical CI use: generate the graph on the base branch and on the PR head,
then diff them. The PR comment in `docs/ci.md` is the human surface for the
same idea.

## Rules

```bash
wavi src docs/architecture.mmd --rules wavi-rules.json [--baseline wavi-baseline.json] [--sarif wavi.sarif]
```

The rules file is JSON:

```json
{
  "forbid": [
    { "from": "src/pages/**", "to": "src/server/**",
      "message": "pages must not import server code" }
  ],
  "noCycles": true,
  "maxFanOut": 8
}
```

- `forbid`: a file matching `from` must not reference a file matching `to`.
  Globs: `**` crosses folders, `*` stays inside one folder, `?` is one
  character. `src/**` also matches `src` itself; `**/*.html` also matches
  `c.html` in the root.
- `noCycles`: no circular reference between files. Each cycle is reported
  once, starting at its smallest file.
- `maxFanOut`: no file may reference more than N other files.

On a violation the command prints one line per violation (`FAIL <id> — <message>`)
and exits 1. Violation ids are stable — they name the files and the rule, not
a position — so they are safe to put in a baseline:

```json
{ "waived": ["forbid:src/pages/**:src/server/**:src/pages/home.js:src/server/db.js"] }
```

Waived violations are reported, not hidden. A waiver that matches nothing
any more is reported as stale: fix the code, then drop the waiver. That is
what makes baselines safe to adopt — a team can turn rules on without fixing
everything on day one, and the waiver list shrinks instead of growing.

`--sarif` writes the unwaived violations as SARIF 2.1.0, for PR annotations
in GitHub code scanning.

### In the GitHub Action

```yaml
- uses: bakunin95/wavi@v3
  with:
    path: src
    output: docs/architecture.mmd
    check: "true"
    rules: wavi-rules.json
    baseline: wavi-baseline.json
```

## What this is not

- Not a type checker and not a linter: rules see references between files,
  not types or style.
- Not an LLM judge: the graph is deterministic and offline; the diff is a
  set difference over stable ids.
- Not a replacement for `--check`: `--check` keeps the committed diagram
  true; rules keep the architecture true. Use both.
