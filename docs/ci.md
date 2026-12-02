# Using wavi in CI

wavi turns a web codebase (JavaScript, TypeScript, HTML, CSS) into a Mermaid class-style diagram. In CI it does one of two jobs:

1. **Keep a diagram current.** Regenerate it on every push and publish it with the build.
2. **Fail when the diagram is stale.** `check: true` regenerates the diagram in a temp folder and fails the job if the committed file differs. Nothing is written.

Option 2 is the one to use for documentation that must stay true: a pull request that changes the structure of the code must also update the diagram.

## Quick start (GitHub Actions)

1. Generate the diagram once and commit it:

   ```powershell
   npx wavi src docs/architecture.mmd
   git add docs/architecture.mmd
   git commit -m "Add architecture diagram"
   ```

2. Add a workflow, for example `.github/workflows/architecture.yml`:

   ```yaml
   name: Architecture diagram
   on: [push, pull_request]

   jobs:
     diagram:
       runs-on: ubuntu-latest
       steps:
         - uses: actions/checkout@v4
         - uses: bakunin95/wavi@v3
           with:
             path: src
             output: docs/architecture.mmd
             check: "true"
             wavi-version: "local"
   ```

3. If someone changes the code without updating the diagram, the job fails and prints the lines that differ:

   ```
   wavi --check: docs/architecture.mmd is out of date. Regenerate it and commit the result.
     - File_app_js --> File_db_js : import
     + File_app_js --> File_api_js : import
   ```

   The fix is to run `npx wavi src docs/architecture.mmd` locally and commit the result.

> Until the release tag exists, `uses: bakunin95/wavi@v3` will not resolve. Use `bakunin95/wavi@<branch>` or a commit SHA in the meantime.
>
> `wavi-version: "local"` matters: until 3.0.0 is published to npm, `wavi-version` defaults to `latest`, which is still 2.1.3 (2017) — it has no `--overview`, no `--rules`, and no MCP server. `local` runs the copy of wavi that ships with the action (3.0.0), so the features on this page work. The repository's own workflows use `local` for the same reason.

## Inputs

| Input | Default | Meaning |
|---|---|---|
| `path` | `.` | Folder to document, relative to the repository root. |
| `output` | `docs/architecture.mmd` | Diagram file to write, or to compare against in check mode. |
| `check` | `false` | `true`: do not write; fail if the committed diagram is out of date. |
| `wavi-version` | `latest` | npm version of wavi to run. `local` uses the copy in the action's own repository. Until 3.0.0 is published, `latest` is 2.1.3 (2017); use `local` for the features on this page. |
| `summary` | `true` | Render the diagram in the job summary (GitHub renders Mermaid there). |
| `upload-artifact` | `false` | Upload the generated diagram as a workflow artifact (not in check mode). |
| `overview` | `false` | Also write the overview: a readable flowchart view (`<output>-overview.mmd`, one node per file). Required when `comment` is `true`. The old `<output>-architecture.mmd` is still written as a deprecated alias. |
| `overview-detail` | `medium` | How much each file shows in the overview: `low` (file + what it is or does), `medium` (+ labelled functions and properties, 8 per section), `high` (+ all functions and properties, labelled, no cap). |
| `architecture` | `false` | Deprecated alias for `overview`. |
| `architecture-detail` | (none) | Deprecated alias for `overview-detail`. |
| `git-ref` | (none) | Branch or ref for the GitHub links in the overview. Empty means the repo's default branch from `refs/remotes/origin/HEAD`; no links when it cannot be resolved. |
| `clusters` | `false` | Also write the clusters view (`<output>-clusters.mmd/.md/.json`): files grouped by what imports what, with couplings, shared services, entry points, outliers and cycles. See `docs/CLUSTERS.md`. |
| `comment` | `false` | Post the overview diagram as a comment on the pull request, and update that same comment on every push. Only runs on `pull_request` events. |
| `token` | (none) | Token used to post the PR comment. Required when `comment` is `true`: pass `${{ secrets.GITHUB_TOKEN }}` from the calling workflow — a composite action cannot read secrets itself. Pass a PAT only for fork PRs, whose default token is read-only. |
| `rules` | (none) | Path to a rules file (`forbid` / `noCycles` / `maxFanOut`). If set, the job fails when the generated graph violates a rule. See `docs/DIFF_AND_RULES.md`. |
| `baseline` | (none) | Path to a baseline file waiving known violations by id. Only used when `rules` is set. |

## Outputs

| Output | Meaning |
|---|---|
| `diagram` | Path of the diagram file that was written or checked. |

## Comment the diagram on every pull request

A diagram pasted into the PR description goes stale the moment the code changes, and editing the description by hand is a chore nobody does. Let CI own it instead: on every push to a PR, the action regenerates the overview diagram from the PR's code and posts (or updates) a single comment carrying it. The comment is found by a hidden marker, so one PR gets one comment, updated in place — never a new comment per commit.

```yaml
name: Architecture diagram comment
on:
  pull_request:
    types: [opened, synchronize, reopened]

permissions:
  contents: read
  pull-requests: write

concurrency:
  group: architecture-comment-${{ github.event.pull_request.number }}
  cancel-in-progress: true

jobs:
  comment:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: bakunin95/wavi@v3
        with:
          path: src
          output: /tmp/wavi-architecture.mmd
          overview: "true"
          comment: "true"
          token: ${{ secrets.GITHUB_TOKEN }}
          summary: "false"
          wavi-version: "local"
```

Notes:

- The diagram is generated from the PR's head commit, so the comment always shows the current structure — including on the very first push.
- The comment names the commit it was generated from, so a reviewer can tell whether it matches the latest push.
- A **View full size** link above the diagram opens it in Mermaid Live, full-screen and zoomable — GitHub renders the diagram inline in the comment but offers no way to enlarge it there.
- **Fork PRs:** the default `GITHUB_TOKEN` is read-only on `pull_request` events from forks, so the comment step logs a warning and skips instead of failing the job. To post comments on fork PRs, run the workflow on `pull_request_target` (with the usual care: check out the PR's head explicitly and do not run untrusted code) or pass a PAT via the `token` input.
- The comment body is capped at GitHub's 65,536-character limit. A diagram too large for a comment fails the step with a clear message; keep the comment for a focused folder (`path: src`) rather than a whole monorepo.

## Recipes

### Publish the diagram with every build

```yaml
- uses: bakunin95/wavi@v3
  with:
    path: src
    output: docs/architecture.mmd
    check: "false"
    upload-artifact: "true"
    wavi-version: "local"
```

The file is regenerated in the runner. Commit it from your own job if you want the repository copy updated automatically (this needs `contents: write` permission).

### Several folders

Run the action once per package:

```yaml
- uses: bakunin95/wavi@v3
  with:
    path: packages/api
    output: docs/api.mmd
    check: "true"
    wavi-version: "local"
- uses: bakunin95/wavi@v3
  with:
    path: packages/web
    output: docs/web.mmd
    check: "true"
    wavi-version: "local"
```

### Keep the cache out of git

wavi keeps a parse cache in `<path>/.wavi/`. Add it to `.gitignore`:

```gitignore
.wavi/
```

## Determinism

The diagram is the same on every machine:

- Paths are relative to the analysed folder, so a laptop and a runner produce identical text.
- Blocks and relations are sorted by content, not by parse order.

So a diff in `docs/architecture.mmd` in a pull request means the structure really changed. Line order is ignored by `check`, so a change that only reorders lines does not fail the job.

## Limits

- wavi reads static code. It sees `import` and `require`, `<script>` and `<link>` tags, and class and function structure. It does not run the code, so dynamically built paths are not followed.
- No SVG is produced in CI: the action skips the Puppeteer Chrome download and works from the `.mmd` text, so no browser is needed. Render SVGs locally instead (see [MERMAID_FORMAT.md](MERMAID_FORMAT.md#optional-image-export)).

## Running the same check locally

```powershell
npx wavi src docs/architecture.mmd --check
```

Exit code `0` means up to date, `1` means out of date or missing. That is the same result the action gives.
