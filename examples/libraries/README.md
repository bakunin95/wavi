# Library examples

WAVI run on the installed packages of eight small, widely used libraries. Each folder holds
`architecture.html` (the diagram, drawn in the browser, with the Mermaid source below it), `architecture.mmd`,
the JSON files, and `recommendation.md`.

Regenerate one with (from the repository root, after `npm install`):

```powershell
node bin/wavi node_modules/<name> examples/libraries/<name>/architecture.mmd --no-cache --no-svg --html
```

| Library | Version | Nodes (files and classes) | Relations | What the diagram shows |
|---|---|---|---|---|
| [ms](ms/architecture.html) | 2.1.3 | 1 | 0 | One file (`index.js`). Nothing to map. |
| [chalk](chalk/architecture.html) | 5.6.2 | 10 | 6 | Two vendored modules (`ansi-styles`, `supports-color`) and `utilities.js`. |
| [minimist](minimist/architecture.html) | 1.2.8 | 17 | 0 | `index.js` plus its `test/` and `example/` files. None imports another, so there are no edges. |
| [debug](debug/architecture.html) | 4.4.3 | 4 | 4 | `src/common.js` is shared by the browser and node entries (fan-in 2). |
| [nanoid](nanoid/architecture.html) | 3.3.11 | 11 | 4 | `url-alphabet/index.js` is shared (fan-in 4); the `async` and `non-secure` entries sit beside it. |
| [semver](semver/architecture.html) | 7.7.4 | 52 | 127 | Hub `classes/semver.js` (fan-in 16), with `classes/range.js` (12) and `functions/compare.js` (11). |
| [uuid](uuid/architecture.html) | 11.1.0 | 184 | 272 | `stringify.js` is imported 9 times in each of four build folders (`esm`, `cjs`, and their browser variants), which do not link to each other. |
| [dayjs](dayjs/architecture.html) | 1.11.20 | 447 | 161 | Core (`dayjs.min.js`, `esm/`), 74 files in `plugin/`, and the locale files. Each plugin is a standalone entry for users, so the rules report them as dead or isolated. |

## What the examples show, and what they do not

- **Entry points.** The rules treat a file as an entry when `package.json` names it (`main`, `module`, `bin`, `exports`).
  Plugin-style packages such as dayjs have many public files that are not named in `package.json`. WAVI reports them as
  dead or isolated code. Those reports are noise for a library like this, not real dead code.
- **Parallel builds.** uuid ships the same modules in four folders. Each folder is a separate graph, so the diagram
  shows four copies with no links between them.
- **Declaration files** (`.d.ts`) are not counted as dead or isolated, since TypeScript reads them through `types`.
- **Findings are a starting point.** Use them to find places to look, not as a list of defects.
