> **Historical note (Dec 1, 2026):** this review predates the Dec 2026 revival and describes a codebase that no longer exists in this form — the JavaScript parser now uses oxc-parser, not Acorn at `ecmaVersion: 6`; output is Mermaid, not DOT; the test suite is 104 tests across 19 files, not one file. Its findings may still hold in places, but verify each one against the current code before acting on it. Kept as history, not as a plan.

# WAVI — Full Methodology Review & Modernization Priorities

This document reviews the current methodology, identifies weaknesses and risks, and sets **prioritized** actions to bring this 2017-era project up to date.

---

## Part 1: Methodology Review

### 1.1 What Works Well

| Area | Assessment |
|------|------------|
| **Core idea** | Reverse-engineering web app structure into a single diagram is clear and useful. The WAE/UML-inspired model (files + logical units as “classes”, references as “relations”) is coherent. |
| **Pipeline** | Scan → identify → parse (HTML/CSS/JS) → DB → DOT → SVG is logical and easy to follow. |
| **Parallel parsing** | Running CSS, HTML, and JS parsers in parallel via `yield [ ... ]` is a good use of I/O parallelism. |
| **Path resolution** | Resolving `script`/`link`/import paths relative to the referring file is the right approach for static analysis. |
| **Multi-language** | Treating HTML, CSS, and JS together in one model matches how front-ends are built. |

### 1.2 Methodology Weaknesses

#### A. Global mutable state (database)

- **Issue:** A single in-memory `db` (classes, relations, identifiedFiles) is shared by all parsers and never reset between runs.
- **Impact:** Running `analyze()` twice in the same process (e.g. tests or programmatic use) reuses and appends to the same data → wrong diagrams and hard-to-debug behavior.
- **Improvement:** Either reset `db` at the start of each `analyze()` or make the pipeline **per-run**: pass a fresh “session” or DB instance into the pipeline so each run is isolated.

#### B. No isolation of analysis runs

- **Issue:** The singleton `Wavi` and shared `db` assume one analysis per process.
- **Improvement:** Design for **multi-run**: each `analyze()` gets its own DB (or explicit reset) and, if needed, no long-lived singleton for analysis state.

#### C. Error handling and robustness

- **Swallowed errors:** In parsers, `.catch(err => console.log("err", err))` then `.then(() => resolve())` means failures are logged but the pipeline still “succeeds.” Failed files don’t appear in the diagram and the user gets no clear signal.
- **Missing guards:**  
  - `fileInfo` in JS parser can be `undefined` if the file path doesn’t match `identifiedFiles` (e.g. different normalization), leading to `fileInfo.id` / `fileInfo.cluster` access throwing.  
  - `correctPathSync`: `parent.match(/(.*)[\/\\]/)[1]` can throw if `parent` has no path separator (e.g. `"index.html"` in current dir).
- **Improvement:** Per-file errors should be collected and either reported (e.g. list of “skipped files + reason”) or surfaced. Add null checks and safe path handling (e.g. `path.dirname(parent)` or guard on match).

#### D. Parser error handling

- **Issue:** `utils.read` / `utils.read_node` never call `reject`; they always `resolve([path, data])`. Read errors are ignored; downstream parsers may then throw on invalid data.
- **Improvement:** Reject on `fs.readFile` error so the pipeline can handle or report read failures.

#### E. JavaScript language support

- **Issue:** Parser is effectively ES6-only: `ecmaVersion: 6`, no explicit support for modern syntax (optional chaining, nullish coalescing, top-level await, etc.). `acorn.parse_dammit` is used for resilience but with old options.
- **Improvement:** Bump to a recent Acorn and `ecmaVersion: "latest"` (or a fixed year), and test with modern JS. Keep a fallback (e.g. try strict parse, then loose) for broken files.

#### F. DOT/SVG generation

- **Issue:** DOT is built by string concatenation. Labels (class names, property/method text) are not escaped for DOT special characters (`"`, `\`, `{`, `}`, `<`, `>`, `|`), which can break the graph or inject unintended layout commands.
- **Improvement:** Escape or sanitize all user-derived strings before inserting into the DOT string (or use a small DOT builder that escapes).

#### G. Cluster relation bug risk

- **Observation:** For cluster edges, the code uses `relation.from` and `relation.to` as both node IDs and as cluster indices (`ltail=cluster_relation.from`). For file-to-file relations this works because file classes use keys 0, 1, 2, … matching cluster_0, cluster_1. If the mapping between class keys and cluster names ever diverges, cluster edges would be wrong.
- **Improvement:** Make the mapping explicit (e.g. store cluster name on the class and use it when emitting cluster edges) so the graph stays correct even if key assignment changes.

---

## Part 2: Dependencies & Ecosystem (2017 → Today)

### 2.1 Critical / Blocking

| Dependency | Current | Issue | Priority |
|------------|---------|--------|----------|
| **viz.js** | `require('./viz.js')` in `lib/graph.js` | File is **not in the repo** (not in `src/lib` or `es5/lib`). Graph generation will throw at runtime. | **P0** – Must fix to run at all. Add a proper dependency (e.g. `viz.js` npm package or `@aduh95/viz.js`) and require it from `node_modules`, or vendor and commit a single file. |
| **fs** / **path** (npm) | `"fs": "0.0.2"`, `"path": "0.12.7"` | These are **not** Node’s built-ins; the npm `fs` is a placeholder. Code that uses `require('fs')` may get the real `fs` via Node’s resolution. Explicit npm deps are redundant and confusing. | **P0** – Remove from `package.json` and use Node’s built-in `fs` and `path` only. |

### 2.2 High Priority (Security, Maintenance, Compatibility)

| Dependency | Current | Issue | Recommendation |
|------------|---------|--------|----------------|
| **cheerio** | ^0.22.0 | Very old; Cheerio 1.x has different API and is maintained. | **P1** – Upgrade to `cheerio` 1.x and adapt API (e.g. `load()`, selectors). |
| **escope** | ^3.6.0 | Unmaintained; community moved to **eslint-scope**. | **P1** – Replace with `eslint-scope` and update JS parser to use its API (scope tree shape may differ slightly). |
| **acorn** | ^7.1.1 | Old; Acorn 8+ has better ES support and different entry points. | **P1** – Upgrade to Acorn 8; use `acorn-loose` package if you need error-tolerant parsing. |
| **acorn-umd** | ^0.4.0 | May be unmaintained; check compatibility with Acorn 8. | **P1** – After Acorn upgrade, verify or replace with manual traversal for import/export. |
| **babel-*** | 6.x (runtime, polyfill, presets) | Babel 6 is obsolete; Node 18+ supports ES modules and modern syntax natively. | **P1** – Drop Babel and run modern JS directly (see build strategy below). |

### 2.3 Medium Priority (Modernization)

| Dependency | Suggestion |
|------------|------------|
| **co** | Replace with native `async/await` and `Promise.all`; remove `co`. |
| **async** | Replace with `fs.promises`, native `Promise.all`, or a small local helper; reduces surface area. |
| **underscore** | Replace with native methods (`Array.prototype.*`, `Object.*`) or a minimal helper; or keep but update to a maintained version if you prefer. |
| **css** | Verify current version and that the AST shape is still what the CSS parser expects after upgrade. |

### 2.4 Build & Entry Point

- **Current:** CLI requires `../es5/index` (transpiled output). So the app is run from **es5**, not from **src**; a Babel build step is required.
- **Improvement:**  
  - **Option A:** Move to **native ESM** or **modern Node (with minimal syntax)** and point `main` and `bin` to `src` (or a single `dist` built without Babel).  
  - **Option B:** Keep a build step but use a modern bundler/transpiler (e.g. `tsup`, `esbuild`) and output to `dist`; CLI uses `dist/index.js`.  
  - **Priority:** **P1** – Align with “drop Babel” and “run from source or a single dist”.

---

## Part 3: Code Quality & Architecture

### 3.1 Testing

- **Current:** `"test": "echo \"Error: no test specified\" && exit 1"` — **no tests**.
- **Impact:** Any refactor (deps, DB reset, error handling) is risky without regression safety.
- **Improvement:** Add a minimal test suite:  
  - **P1:** At least one **integration test**: run `analyze()` on a small fixture (a few HTML/CSS/JS files), then assert the SVG exists and contains expected strings or structure (e.g. file names, relation arrows).  
  - **P2:** Unit tests for pure functions (e.g. `correctPathSync`, DOT escaping, `parsersHelper`).

### 3.2 Typo and naming

- **Current:** `indentifyFiles` (typo for “identify”).  
- **Improvement:** Rename to `identifyFiles` and update all call sites. **P2.**

### 3.3 Singletons

- **Current:** `Wavi`, `Html`, `Css`, `Javascript` use a manual singleton pattern.  
- **Assessment:** For a CLI that runs once, this is acceptable, but it makes testing and multi-run harder.  
- **Improvement:** Prefer **factory or dependency injection**: e.g. `createWavi({ db, graph })` so tests can inject a fresh DB. Can be **P2** after P0/P1.

### 3.4 File discovery (scan)

- **Current:** Callback-based, uses `async` and string concatenation for paths (`dir + '/' + file`).  
- **Improvement:** Use `path.join(dir, file)` and consider `fs.promises` + `fs.readdir` with recursive option (Node 18+) or a small recursive helper. **P2.**

---

## Part 4: Feature and UX Gaps

- **No JSON/DOT output from CLI:** `WRITE_RESULTS_TO_JSON` and `WRITE_RESULTS_TO_DOT` are hardcoded `false` and write to fixed filenames.  
  - **Improvement:** Add CLI flags (e.g. `--json`, `--dot`) and optional output paths. **P2.**
- **No `--ignore` / include list:** Only `node_modules` is excluded; no way to ignore other dirs (e.g. `dist`, `vendor`).  
  - **Improvement:** Support an ignore list (glob or list of dir names). **P2.**
- **Output directory:** If `website_target` is e.g. `out/graph.svg`, the code doesn’t ensure `out` exists.  
  - **Improvement:** Use `mkdirp` (or `fs.mkdirSync(..., { recursive: true })`) before writing the SVG. **P1** (already have `mkdirp` in package.json but it’s not used for the target path).

---

## Part 5: Prioritized Roadmap

### P0 — Must fix (project doesn’t run or is unsafe)

1. **Resolve viz.js**  
   - Add a proper dependency (e.g. `viz.js` or `@aduh95/viz.js`) and in `graph.js` require it from `node_modules`, **or** vendor a single `viz.js` and document it.  
   - Ensure the SVG generation path is tested (e.g. run CLI on the example site and open the SVG).

2. **Remove fake `fs` / `path` from package.json**  
   - Delete `"fs"` and `"path"` from `dependencies`.  
   - Rely on Node’s built-in `fs` and `path` everywhere.

3. **Harden critical paths**  
   - In JS parser: if `fileInfo` is undefined, skip the file and log a warning (or collect and report at the end).  
   - In `correctPathSync`: handle missing path separator (e.g. use `path.dirname(parent)` or fallback to `''` when match is null).  
   - In `utils.read` / `read_node`: call `reject(err)` when `fs.readFile` fails so the pipeline doesn’t silently ignore read errors.

### P1 — High (stability, security, maintainability)

4. **Reset DB at the start of each run**  
   - At the beginning of `analyze()`, clear `db.classes`, `db.relations`, `db.count`, and optionally `db.identifiedFiles`, so multiple runs in the same process produce correct results.

5. **Ensure output directory exists**  
   - Before writing the SVG, create the target directory (e.g. `path.dirname(website_target)`) with `mkdirp` or `fs.mkdirSync(..., { recursive: true })`.

6. **Dependency upgrades**  
   - Upgrade **cheerio** to 1.x and adapt the HTML parser.  
   - Replace **escope** with **eslint-scope** and update the JS parser.  
   - Upgrade **acorn** to 8 (and **acorn-umd** or replace import detection).  
   - Remove **Babel** and run modern JS directly (or use a single modern build step); point `main`/`bin` to the runnable entry.

7. **One integration test**  
   - Run the analyzer on `es5/example/website_example` (or a small copy), assert the output SVG is generated and contains expected file names or relations. Run in CI.

8. **Escape DOT labels**  
   - Introduce a small helper that escapes `"`, `\`, `{`, `}`, `<`, `>`, `|` (and newlines) in class names, property names, and method names before building the DOT string. Use it everywhere user content is embedded.

### P2 — Medium (quality, UX, technical debt)

9. **Rename `indentifyFiles` → `identifyFiles`.**

10. **Improve error reporting**  
    - Collect parse/read errors per file and at the end print a summary (e.g. “Skipped: file.js (parse error), missing.html (not found)”). Optionally support `--strict` to exit with non-zero if any file failed.

11. **Replace co + async with native async/await** in `index.js` and scan/utils where it simplifies the code.

12. **CLI flags**  
    - Add `--json [path]`, `--dot [path]`, and optionally `--ignore` for directories.

13. **Optional: replace underscore** with native code or a minimal helper set to reduce dependency surface.

### P3 — Later (nice to have)

14. **Per-run DB / no global singleton**  
    - Refactor so each `analyze()` uses a new DB instance (or an explicit reset), and consider injectable dependencies for testability.

15. **Explicit cluster ↔ key mapping**  
    - When emitting cluster edges, resolve cluster name from the class object instead of assuming `cluster_<key>`.

16. **Support modern JS syntax**  
    - Set `ecmaVersion: "latest"` (or a recent year) in Acorn and test; handle optional chaining, nullish coalescing, etc.

17. **Documentation**  
    - Update README with current Node version, install/run instructions, and note that the project was modernized in 2025. Link to `concept.md` and this review.

---

## Summary Table

| Priority | Focus | Key actions |
|----------|--------|-------------|
| **P0** | Run & safety | viz.js dependency, remove fake fs/path, guard fileInfo & correctPathSync, reject on read errors |
| **P1** | Stability & deps | DB reset per run, mkdir for output, cheerio/escope/acorn upgrades, drop Babel, one integration test, DOT escaping |
| **P2** | Quality & UX | Fix typo, error summary, async/await, CLI flags (--json, --dot), reduce underscore |
| **P3** | Architecture | Per-run DB/singleton refactor, explicit cluster mapping, latest JS, docs |

Tackling **P0** first makes the project runnable and safer; **P1** makes it maintainable and aligned with current ecosystem; **P2** improves usability and code quality; **P3** sets the stage for long-term maintainability.
