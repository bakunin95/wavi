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
   ```

3. If someone changes the code without updating the diagram, the job fails and prints the lines that differ:

   ```
   wavi --check: docs/architecture.mmd is out of date. Regenerate it and commit the result.
     - File_app_js --> File_db_js : import
     + File_app_js --> File_api_js : import
   ```

   The fix is to run `npx wavi src docs/architecture.mmd` locally and commit the result.

> Until the release tag exists, `uses: bakunin95/wavi@v3` will not resolve. Use `bakunin95/wavi@<branch>` or a commit SHA in the meantime.

## Inputs

| Input | Default | Meaning |
|---|---|---|
| `path` | `.` | Folder to document, relative to the repository root. |
| `output` | `docs/architecture.mmd` | Diagram file to write, or to compare against in check mode. |
| `check` | `false` | `true`: do not write; fail if the committed diagram is out of date. |
| `wavi-version` | `latest` | npm version of wavi to run. `local` uses the copy in the action's own repository. |
| `summary` | `true` | Render the diagram in the job summary (GitHub renders Mermaid there). |
| `upload-artifact` | `false` | Upload the generated diagram as a workflow artifact (not in check mode). |

## Outputs

| Output | Meaning |
|---|---|
| `diagram` | Path of the diagram file that was written or checked. |

## Recipes

### Publish the diagram with every build

```yaml
- uses: bakunin95/wavi@v3
  with:
    path: src
    output: docs/architecture.mmd
    check: "false"
    upload-artifact: "true"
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
- uses: bakunin95/wavi@v3
  with:
    path: packages/web
    output: docs/web.mmd
    check: "true"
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
- The SVG is produced only when `@mermaid-js/mermaid-cli` is installed. The action installs with `--omit=optional` and works from the `.mmd` text, so no browser is needed in CI.

## Running the same check locally

```powershell
npx wavi src docs/architecture.mmd --check
```

Exit code `0` means up to date, `1` means out of date or missing. That is the same result the action gives.
