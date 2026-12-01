# WAVI — Project Goal and Methodology

## 1. Project Goal

**WAVI** is a **documentation tool** for web codebases. It reads the source of a Node.js web application (JavaScript, TypeScript, HTML, CSS) and writes an architecture diagram that is kept in the repository next to the code.

WAVI is meant to run in continuous integration:

- A developer generates the diagram locally and commits it.
- CI runs WAVI in `--check` mode. The build fails when the committed diagram no longer matches the code, so the documentation cannot drift silently.

WAVI does not run the application and does not try to recover an undocumented system. It documents what the code says.

---

## 2. Problem Addressed

Architecture documentation for front-end code goes stale because:

- The code mixes several languages (HTML, CSS, JavaScript, TypeScript) with different roles.
- Links between parts (which page loads which script or stylesheet, which module imports which) are implicit and spread over many files.
- Nothing in a normal review workflow checks whether a hand-written diagram still matches the code.

WAVI generates the structure from the code itself, and CI makes the generated structure the thing that is reviewed.

---

## 3. Methodology Overview

The pipeline is:

1. **Scan** the analysed folder for files with the configured extensions (default: `js`, `ts`, `tsx`, `jsx`, `html`, `css`).
2. **Identify** each file. Every file becomes a top-level entry in the model.
3. **Parse** each file with the parser for its type (HTML, CSS, JavaScript/TypeScript). Parsers can be extended with plugins listed in `wavi.config.json`.
4. **Store** the result as a tree (folder → file → members) with a key index. Relations between files and members are kept as a flat list of edges.
5. **Write** the outputs: a Mermaid `classDiagram` (`.mmd`), the tree as `data.json`, the relations as `relations.json`, optionally a compact graph (`wavi-graph.json`) and an SVG rendered with mermaid-cli.
6. **Check** (optional): compare the generated Mermaid text with the committed `.mmd` and report whether it is up to date.

Outputs are deterministic. Identifiers come from file paths, lines are sorted, and labels are relative to the analysed folder, so the same code produces the same diagram on a laptop and on a CI runner.

---

## 4. Conceptual Model

### 4.1 What Is a "Class"?

A **class** is a box in the diagram. It is either:

- **A file** (HTML, CSS, JS, TS), with a stereotype and a fill colour that show its type, or
- **A logical unit inside a file**: a DOM element that has children, a CSS rule, a JavaScript scope, function or exported member.

"Class" is meant in the UML sense: a named box with optional properties and methods. It does not have to be an ES6 class.

### 4.2 What Is a "Relation"?

Relations are edges between classes. They describe:

- **References between files**: HTML → script (`<script src>`), HTML → stylesheet (`<link href>`), JS/TS → JS/TS (`import`, `require`, JSX component usage).
- **Navigation between pages**: `<a href>` → `navigatesTo`, `<form action>` → `submitsTo`.
- **Reachability**: a stylesheet → a page whose tags, classes or ids its selectors target (`styles`).
- **Containment** within a file: parent element → child element, stylesheet → rule, outer scope → inner function.

File-to-file relations are drawn as cluster-level edges, so each file reads as one group in the diagram.

### 4.2.1 What a file does

Structure alone does not explain a web app. Each file also carries **capabilities**: small facts `{ kind, name, detail, line }` such as `network POST — /api/users`, `event click — button#save`, `token --brand — #0af`, `route GET /users` or `component App`. Capabilities are recorded statically from the AST and the DOM/CSS ASTs, written to the JSON outputs, summarised in `<name>-report.md`, and the behavioural kinds are drawn inside the file box. A file with no observable behaviour is reported as "declarations only" rather than looking identical to a file that fetches data.

### 4.3 Visual Encoding

- **Fill colour** shows the file type (HTML, CSS, JS, TS, TSX, JSX, JSON).
- **Stereotypes** («HTML», «CSS», «JavaScript», «OBJECT», …) label the kind of artifact.
- **Arrows** show relations. Containment is drawn as composition; navigation, imports, JSX rendering and stylesheet reach have their own labels.
- **Capability lines** inside a file box answer "what does this file do?" before its declarations.
- **Noise is suppressed**: document skeleton tags (`html`, `head`, `body`), empty CSS rules and duplicate anchor properties are not drawn.

---

## 5. Technical Methodology by Language

### 5.1 File Discovery

- **Input:** the analysed folder.
- **Process:** recursive scan with the configured extensions. `node_modules` and other ignored folders are skipped.
- **Output:** a list of file paths and a folder tree.

### 5.2 File Identification

- Each path is classified by extension and given a type and fill colour.
- Identified files are the lookup table used to resolve references between files.

### 5.3 HTML Parsing

- Parsed with Cheerio.
- `<script src>` and `<link href>` are resolved relative to the page and become `htmlToJs` / `htmlToCss` relations.
- `<a href>` and `<area href>` become `navigatesTo` relations; `<form action>` becomes `submitsTo`.
- Page title and `lang` are recorded. Tags, classes and ids are recorded so a stylesheet can be matched to the pages it styles.
- Elements with children become classes with a containment relation from their parent. Leaf attributes such as `href` and `src` become properties.
- Inline `<script>` and `<style>` are recorded as capabilities with a one-line preview. `html`, `head` and `body` are transparent: no boxes, but their children are still parsed.

### 5.4 CSS Parsing

- Parsed with the `css` package into an AST.
- Each non-empty rule becomes a class contained by the stylesheet, and each declaration becomes a property of that rule. Empty rules are skipped.
- Custom properties (`--brand`) become design tokens; `@media` and `@import` are recorded as capabilities.
- A post-parse pass adds `styles` edges from a stylesheet to each page whose tags/classes/ids match one of its selectors, and marks stylesheets that no scanned page loads.

### 5.5 JavaScript and TypeScript Parsing

- Parsed with `oxc-parser`, including TypeScript, TSX and JSX directly.
- Imports, requires, re-exports and dynamic `import()` are resolved relative to the importing file and become `jsImport` relations. JSX component usage becomes a `renders` relation.
- Scopes (functions, blocks) become classes contained by their enclosing scope. Functions become methods; variables and exported assignments become properties. Top-level object literals become classes with their own members.
- A capability reader records dialogs, network calls, events, storage, timers, DOM access, routes, components, hooks, environment reads and exports, each with a line number when available.
- Names and values are normalised to one line and length-limited so that labels stay readable, without stripping meaningful characters (`#`, `/`, quotes).

---

## 6. Data Model

The in-memory model is a **tree**:

- **Folder** nodes hold `folders` and `files`.
- **File** nodes hold the file's `fileType`, `path`, a `key`, `capabilities[]`, and `members`.
- **Member** nodes (classes inside a file) hold `key`, `name`, `type`, `properties[]`, `methods[]` and `capabilities[]`.
- **Relations** are a flat list of edges `{ from, to, relationship, fromPath, toPath }`.

A **capability** is `{ kind, name?, detail?, line? }`, de-duplicated and sorted. `data.json` is the tree (`{ root, relations }`). `relations.json` is the flat edge list. `wavi-graph.json` is the compact nodes/edges form, with each file's capabilities and a one-line summary. Internally a key index gives direct access to any class by its id.

---

## 7. Output and Check

- **Mermaid** (`.mmd`) is the structural output and the file that is committed and checked. An SVG is rendered from it when mermaid-cli is installed.
- **`<name>-report.md`** is the behavioural output: pages and navigation, script side effects, stylesheet reach, design tokens and orphan files. It is written next to the diagram unless `--no-report` is passed.
- **`--check`** generates into a temporary folder, compares the result with the committed `.mmd` (ignoring line order and surrounding whitespace), and exits with code 1 when they differ. It writes nothing to the target.
- **Cache**: per-file content hashes (`.wavi/cache.json`) and a stored model snapshot (`.wavi/model.json`) let an unchanged codebase skip parsing. A snapshot is only reused when every file hash, the effective configuration and the snapshot version still match.

---

## 8. CLI and CI

- **Command:** `wavi <folder> [output.mmd] [options]`. Use `--check` in CI.
- **GitHub Action:** a composite action (`action.yml`) installs WAVI, runs it (with `--check` when requested), writes a Mermaid summary to the job summary, and can upload the diagram as an artifact. See [docs/ci.md](docs/ci.md).
- **Dashboard** (`dashboard/`): a desktop or web viewer for the generated artifacts. It is optional and not needed for CI.

---

## 9. Design Choices Summary

| Aspect | Choice |
|--------|--------|
| **Purpose** | Documentation kept in the repo and checked in CI. |
| **Paradigm** | Static analysis of source files. Nothing is executed. |
| **Abstraction** | UML-like: classes = files and their members; relations = references and containment. |
| **Languages** | HTML, CSS, JavaScript, TypeScript (JSX/TSX supported). |
| **Primary output** | Deterministic Mermaid `classDiagram` text plus a behavioural Markdown report. |
| **Structured output** | Tree `data.json`, flat `relations.json`, optional `wavi-graph.json` with per-file capabilities. |
| **State** | In-memory model per run, plus an optional on-disk cache. No database. |
| **Path handling** | Relative to the analysed folder; identical output across machines. |

---

## 10. Limitations and Intended Use

- **Static analysis only:** no execution, no bundler, no browser. Runtime-loaded resources and dynamically added selectors or listeners are not seen.
- **Path resolution:** depends on file paths; generated, aliased or external URLs may not resolve, and `node_modules` is not scanned.
- **JavaScript:** records observable facts (calls, events, routes, components) but is not a type checker or control-flow analysis. Request/response shapes and actual state transitions are out of scope.
- **Intent:** facts are recorded, not guessed. WAVI does not infer business rules or design patterns from names.
- **Purpose:** keeping architecture documentation current and reviewable. It does not replace runtime, security or dependency analysis. The exact per-language contract and edge legend are in [docs/SEMANTICS.md](docs/SEMANTICS.md).
