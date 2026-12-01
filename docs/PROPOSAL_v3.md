> **Historical note (Dec 1, 2026):** this proposal predates the Dec 2026 revival and was not implemented as written. Version 3.0.0 has since shipped (Dec 2026) with a different scope — the guardrail: stable ids, semantic diff, rules, MCP server, architecture view — not the pipeline rewrite proposed here. The cache now persists a model snapshot (`src/lib/cache.js`, `test/cache.test.js`) instead of hashes alone; the other items are unverified against the current code. Kept as history, not as a plan.

# WAVI proposal: 2.1.2 → 3.0.0

Status: proposal (not implemented). Based on a read of `src/`, `bin/wavi`, `test/`, and a reproduction run on `es5/example/website_example`.

## 1. What I found

### Confirmed bug (fix first, ship as 2.1.3)

**The file cache drops data on every warm run.** `analyzerMediator.analyze` calls `db.reset()`, then `cache.filesToParse` returns only changed files, and only those are parsed. Unchanged files are never re-parsed, so their properties, methods and relations never reach the in-memory db.

Reproduced on a copy of `es5/example/website_example`:

| Run | Classes | Relations | Properties | Methods |
|---|---|---|---|---|
| `--no-cache` | 21 | 20 | 18 | 2 |
| Warm cache (default) | 8 | 0 | 0 | 0 |

The default mode is the cached one, so a normal `wavi` run after the first one produces a degraded diagram. The cache must either persist the parsed model per file (and merge it back) or the pipeline must always parse everything and cache only the output.

### Other issues

1. **Global mutable state.** `src/lib/database.js` is a module-level singleton. `reset()` does not clear `warnings` or `directoryTree`. Two analyses in one process (the dashboard server, tests) share state.
2. **Duplicate layers.** `parsers/facade.js` → `registry.js` → `parserStrategy.js` → `parserRunner.js` is four hops to call three parsers. `utils/*Api.js` (`pathAndFileApi`, `scanApi`, `timerApi`) are thin wrappers over `pathAndFile`, `scan`, `timer`. `lib/store.js` is marked "not currently used". `analyzerMediator.js` duplicates `analyzer`-style orchestration already split across `lib/*`.
3. **Silent failures.** `registry.loadPlugins` swallows every `require` error. A typo in `plugins` in `wavi.config.json` produces no warning. `analyzerMediator.onerror` logs and returns, so `analyze()` resolves and the CLI exits 0 on failure.
4. **Dead or misleading flags.** `--dot` and `--mermaid` are no-ops but still documented as options in `bin/wavi`. The README documents `--dot` and `--mermaid` as working.
5. **Wrong extension logic.** In `analyzerMediator`, `cfg.extensions.length === 0` replaces the list with defaults, but the config loader already supplies defaults, so the branch is effectively unreachable.
6. **Parser coupling.** `parserRunner.runParsers` branches on extension names (`js`, `ts`, `tsx`, `jsx`) and matches class objects by `cls.name` for html/css. Adding a language means editing the runner.
7. **Test coverage.** `test/` has one file (`config.test.js`, 1 test). Nothing covers parsers, cache, output, or the CLI.
8. **Mixed naming and style.** `var`/`let`/`const` mixed, ES5 and ES2015 mixed, `function` and method shorthand mixed. README says "camelCase files, PascalCase legacy classes".
9. **Environment noise.** `mermaid-cli` fails on machines without a Chrome for Puppeteer and prints a long stack trace. This should be a one-line warning with the fix command.
10. **Working tree is mid-refactor.** `git status` shows about 40 modified and ~15 untracked files (`src/domain/`, `src/lib/recommendationEngine/`, `*Api.js`, `analyzerMediator.js`). The refactor looks half-done: both old and new modules exist side by side. This proposal assumes the refactor is the direction and finishes it.

## 2. Target architecture (3.0)

```
bin/wavi                 CLI: parse args only, call application.run()
src/app/run.js           orchestrates one analysis, returns a Result object (no globals)
src/domain/model.js      Model: classes, relations, warnings, directoryTree (instance, not singleton)
src/domain/types.js      ClassNode, Relation, Warning shapes (single source of truth)
src/pipeline/
    scan.js              walk files, honour excludeDirs/extensions
    identify.js          file → node (type, fill)
    cache.js             per-file: { hash, nodes[], relations[] } persisted together
    parse.js             for each file to parse: parser.parse(file) → partial model
    merge.js             union of cached partials + fresh partials → Model
    recommend.js         optional, runs on the merged Model
src/parsers/
    index.js             registry: [html, css, javascript] + validated plugins
    html.js, css.js, javascript.js   each implements { name, extensions, parse(file, ctx) → Partial }
src/output/
    mermaid.js, svg.js, json.js, graphIndex.js, recommendations.md
src/errors.js            typed errors: ConfigError, PluginError, ParseError
```

### Key changes

- **Cache stores results, not just hashes.** Each file's cache entry holds its parsed partial (classes, relations, warnings). A warm run loads cached partials and parses only changed files, then merges them. This fixes the bug above and keeps the speedup.
- **One model per run.** `Model` is created per `run()` and passed in. Removes `db` singleton and `reset()`. Makes the dashboard and tests safe.
- **Parsers implement one interface.** `{ name, extensions, parse(file, ctx) }`. The runner loops over parsers and files; no extension branching. Plugins are validated against the same interface and fail loudly with the plugin name.
- **Delete the layers.** Remove `facade.js`, `registry.js` (merge into `parsers/index.js`), `parserStrategy.js` (validation becomes a function), all `*Api.js`, and `store.js` (unused). Verify `src/lib/recommendationEngine/` vs `recommendationEngine.js` and keep one.
- **Typed exit codes.** `run()` resolves to `{ ok, errors, warnings, summary }`. CLI exits 1 on error, 0 otherwise. Warnings print by default, with `--quiet` to hide.
- **Options cleanup.** Remove `--dot` and `--mermaid` (or implement `--dot`, since Graphviz output is in the README). Keep `--mermaid` as default output; decide the no-op flags explicitly in the changelog.
- **SVG rendering is optional and quiet.** Detect mmdc and Chrome up front; if either is missing, print one line with the install command.
- **Style.** Pick one: ES2020 modules via CommonJS, `const`/`let`, method shorthand. Run ESLint + Prettier. Keep camelCase file names per the README.

## 3. Versioning and rollout

| Version | Scope | Breaking? |
|---|---|---|
| **2.1.3** | Fix cache merge (cache stores per-file partials; tests added for warm vs cold equality). Fix `onerror` exit code. | No |
| **2.2.0** | Delete `*Api.js`, `store.js`, `facade.js`, `registry.js` duplication. Plugin errors fail loudly. Quiet mermaid-cli warning. Resolve `--dot`/`--mermaid` docs. | Only for plugins that relied on silent failure |
| **3.0.0** | Model as instance, parsers with `parse(file, ctx)` interface, new `run()` API returning Result, output modules split. | Yes: `require("wavi").analyze` signature changes; plugin `parse` signature gains `ctx` |

Keep `analyze(options, folder, target)` as a thin shim in 3.0 that calls the new `run()`, so existing callers keep working for one major.

## 4. Test plan

Add these before the refactor, so each step is checked:

1. **Golden test:** `es5/example/website_example` cold run equals `es5/example/result/data.json` and `relations.json` (after normalising paths).
2. **Cache equality:** cold run output === warm run output, for an unchanged tree and for one touched file.
3. **Cache invalidation:** change a file's content; only that file re-parses (assert via a spy on the parser).
4. **Parser unit tests:** one fixture each for html, css, js, ts, tsx (sucrase path), and a JS file with a parse error (warning recorded, run still produces output).
5. **Plugin tests:** valid plugin loads; plugin with missing `parse` throws `PluginError` naming the plugin.
6. **CLI tests:** exit codes for success, config error, and missing folder.
7. **Re-entrancy:** two `run()` calls in one process produce independent results.

Test runner stays `mocha` (already in devDependencies).

## 5. Open decisions for you

1. **Is 3.0 a breaking release for external users?** If the npm package has users calling `require("wavi").analyze`, keep the shim (recommended). If not, drop the shim and ship a simpler 3.0.
2. **`--dot`:** implement Graphviz output, or remove the flag and README section? Recommendation: remove unless you use it.
3. **Recommendations engine (948 lines):** keep as-is behind `--recommendations`, or split into rule modules? Recommendation: keep behaviour, split into `src/recommend/rules/*.js` in 3.0.
4. **Working tree:** the uncommitted refactor (`src/domain/`, `*Api.js`, `analyzerMediator.js`, …) overlaps with this plan. Recommendation: commit or stash it before 2.1.3 so the cache fix lands on a clean base.
11. **Repo holds unrelated and duplicate code.** `bullbear/` (181 files, a React/TypeScript game app with its own `.wavi` caches) and `examples/typescript_example/` sit beside the library. `es5/` is a full older copy of the library (`lib/`, `parsers/`, `utils/`) that will drift from `src/`. `src/domain/` holds only a README. `bullbear/` has been moved out to `D:\Git\bullbear` (181 files, untracked in wavi, no references from wavi). The old `es5/` library copy (`lib/`, `parsers/`, `utils/`, `index.js.map`) has been moved to `D:\Git\wavi-es5-archive`. `es5/example/` stays because the `example` npm script and the README image use it.

## 6. Recommended first step

Write the golden and cache-equality tests (section 4, items 1–2) and fix the cache in 2.1.3. Those two items cover the one confirmed correctness bug and give a safety net for everything after it.
