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

- **References between files**: HTML → script (`<script src>`), HTML → stylesheet (`<link href>`), JS/TS → JS/TS (`import`, `require`).
- **Containment** within a file: parent element → child element, stylesheet → rule, outer scope → inner function.

File-to-file relations are drawn as cluster-level edges, so each file reads as one group in the diagram.

### 4.3 Visual Encoding

- **Fill colour** shows the file type (HTML, CSS, JS, TS, TSX, JSX, JSON).
- **Stereotypes** («HTML», «CSS», «JavaScript», …) label the kind of artifact.
- **Arrows** show relations. Containment is drawn as composition.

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
- `<script src>` and `<link href>` are resolved relative to the page and become file-to-file relations.
- Elements with children become classes with a containment relation from their parent. Leaf attributes such as `id`, `href` and `src` become properties.

### 5.4 CSS Parsing

- Parsed with the `css` package into an AST.
- Each rule becomes a class contained by the stylesheet, and each declaration becomes a property of that rule.

### 5.5 JavaScript and TypeScript Parsing

- Parsed with Acorn. TypeScript and TSX are transpiled with Sucrase before parsing, so their types are removed and only the structure remains.
- Imports and requires are resolved relative to the importing file and become relations.
- Scopes (functions, blocks) become classes contained by their enclosing scope. Functions become methods; variables and exported assignments become properties.
- Names and values are sanitised and length-limited so that labels stay readable.

---

## 6. Data Model

The in-memory model is a **tree**:

- **Folder** nodes hold `folders` and `files`.
- **File** nodes hold the file's `fileType`, `path`, a `key`, and `members`.
- **Member** nodes (classes inside a file) hold `key`, `name`, `type`, `properties[]` and `methods[]`.
- **Relations** are a flat list of edges `{ from, to, relationship, fromPath, toPath }`.

`data.json` is the tree (`{ root, relations }`). `relations.json` is the flat edge list. Internally a key index gives direct access to any class by its id.

---

## 7. Output and Check

- **Mermaid** (`.mmd`) is the primary output and the file that is committed and checked. An SVG is rendered from it when mermaid-cli is installed.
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
| **Primary output** | Deterministic Mermaid `classDiagram` text. |
| **Structured output** | Tree `data.json`, flat `relations.json`, optional `wavi-graph.json`. |
| **State** | In-memory model per run, plus an optional on-disk cache. No database. |
| **Path handling** | Relative to the analysed folder; identical output across machines. |

---

## 10. Limitations and Intended Use

- **Static analysis only:** no execution, no dynamic imports, no runtime-loaded resources.
- **Path resolution:** depends on file paths; generated or external URLs may not resolve.
- **JavaScript:** focuses on structure (scopes, functions, variables, exports). It is not a type or control-flow analysis.
- **Purpose:** keeping architecture documentation current and reviewable. It does not replace runtime, security or dependency analysis.
