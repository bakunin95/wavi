# WAVI — Project Goal and Methodology

## 1. Project Goal

**WAVI (Web Application Viewer 2)** is a **reverse-engineering and documentation tool** for Node.js web applications. Its purpose is to:

- **Recover and represent** the structure of a web application (HTML, CSS, JavaScript) in a single, visual form.
- **Generate an SVG class diagram** that shows files, their internal structure, and how they reference each other.
- **Support developers** who need to document an existing codebase or understand a heterogeneous, multi-language front-end without up-to-date docs.

The tool is inspired by the **Web Application Extension (WAE) for UML**: it treats a web app as a set of “classes” (files and logical units) and “relations” (references and containment), and renders them in a UML-like diagram.

---

## 2. Problem Addressed

Web applications are hard to understand and maintain because:

- They mix **several languages** (HTML, CSS, JavaScript) with different roles and syntax.
- **Interactions** between these parts (e.g. which HTML loads which JS/CSS) are often implicit and scattered.
- **Documentation** is often missing or outdated, so the real structure must be recovered from the code.

WAVI addresses this by **reverse-engineering** the codebase and **recovering** its structure, then **representing** it as a class diagram.

---

## 3. Methodology Overview

WAVI uses a **pipeline** of steps:

1. **Scan** the website folder for relevant files (`.html`, `.css`, `.js`).
2. **Identify** each file as a “class” and assign it to a cluster (one cluster per file).
3. **Parse** each file according to its type (HTML, CSS, JavaScript) and extract structure and references.
4. **Store** all extracted “classes” and “relations” in an in-memory database.
5. **Build** a DOT (Graphviz) description of the diagram from classes and relations.
6. **Render** the DOT to SVG and write the result to the given path.

The pipeline is **file-centric**: every artifact is a file (or a logical unit inside a file), and relations are derived from references (e.g. `<script src>`, `<link href>`, `import`/`require`) and from containment (e.g. DOM nodes, CSS rules, JS scopes).

---

## 4. Conceptual Model

### 4.1 What Is a “Class”?

In WAVI, a **class** is either:

- **A file** (HTML, CSS, or JS), represented as a node with a stereotype («HTML», «CSS», «JavaScript») and optional internal structure, or  
- **A logical unit inside a file** (e.g. a DOM element with children, a CSS rule, a JavaScript scope/function).

So “class” is used in the UML/diagram sense: a box with a name, optional properties, and optional methods, not necessarily an ES6 class.

### 4.2 What Is a “Relation”?

Relations link classes and represent:

- **References between files**  
  - HTML → JS (e.g. `<script src="...">`).  
  - HTML → CSS (e.g. `<link href="...">`).  
  - JS → JS (e.g. ES6/AMD/CJS imports via `acorn-umd`).  
- **Composition**  
  - Parent → child within the same artifact (e.g. HTML container → child element, file → CSS rule, outer JS scope → inner function/block).

Relations can be **cluster-level** (file-to-file) or **node-level** (element/scope to element/scope). The graph uses DOT clusters so that each file is a subgraph containing its internal nodes.

### 4.3 Visual Encoding

- **Fill color** indicates type: e.g. HTML (e.g. lightsalmon/lavender), CSS (e.g. lightgreen/palegreen), JavaScript (e.g. lightyellow/lightblue), and internal elements (e.g. pink, khaki) for DOM/scopes.
- **Stereotypes** in the form «HTML», «CSS», «JavaScript» (and «GLOBAL» where applicable) label the kind of artifact.
- **Arrows** show relations; composition can use a diamond (arrowtail) and cluster edges use `ltail`/`lhead` in DOT.

---

## 5. Technical Methodology by Language

### 5.1 File Discovery (Scan)

- **Input:** Root folder of the website.
- **Process:** Recursive directory scan with a list of suffixes: `['js', 'html', 'css']`.
- **Options:** `node_modules` can be excluded.
- **Output:** Flat list of file paths. Each path is then turned into an initial “class” (one per file) and assigned a cluster ID.

### 5.2 File Identification

- Each path is classified by extension (`.html` → HTML, `.css` → CSS, `.js` → JS).
- A color and type are assigned; a unique cluster name (e.g. `cluster_0`, `cluster_1`) is created per file.
- These initial classes are stored in the **database** and later enriched by the parsers.

### 5.3 HTML Parsing

- **Library:** Cheerio (HTML parsed as DOM-like structure).
- **Process:**  
  - Load the file with Cheerio.  
  - Walk the tree recursively.  
  - For **`<script src="...">`** and **`<link href="...">`**: resolve the path relative to the current HTML file, match against the list of identified files, and add a **relation** from the current HTML “class” to the target file’s class (cluster relation).  
  - For **elements**: leaf elements are added as **properties** of the current node (tag name, id, href/src when relevant); elements with children become new **classes** with a **composition** relation from the parent.
- Path resolution uses the parent HTML file’s directory so that relative `src`/`href` point to the correct JS/CSS file in the project.

### 5.4 CSS Parsing

- **Library:** `css` (CSS parser producing an AST).
- **Process:**  
  - Parse the stylesheet.  
  - For each **rule** (with selectors): create a new **class** (e.g. selector text as name, “palegreen” fill), and a **composition** relation from the CSS file’s class to this rule class.  
  - For each **declaration** in the rule: add a **property** (property name, value) to that rule class.

So the structure is: **CSS file → rule “classes” → properties**.

### 5.5 JavaScript Parsing

- **Libraries:** Acorn (AST), escope (scope tree), estraverse (traversal), acorn-umd (import/export detection).
- **Process:**  
  - Parse with Acorn (ES6, module, loose parsing).  
  - **Imports:** Use `acorn-umd` to find ES6/AMD/CJS imports; resolve paths relative to the current JS file; add a **relation** (e.g. generalization or dependency) from the current file to the target file (cluster relation).  
  - **Scopes:** Use escope to get all scopes. For each scope (except module/global and certain function-expression cases), create a **class** and a **composition** relation from the parent scope’s class. Name comes from block type, expression type, or function name.  
  - **AST traversal (estraverse):**  
    - **FunctionDeclaration / FunctionExpression:** Add **methods** (name, params) to the current scope’s class, or set the scope’s name for nested functions.  
    - **VariableDeclarator:** Handed to `initStatement.parse()` to decide if it’s a property or method; add to current scope.  
    - **AssignmentExpression:** Handed to `assignmentExpression.parse()` to classify as property or method (e.g. `exports.x`, `module.exports`, literals, NewExpression, etc.); add to current scope.
- **Helpers:**  
  - `parsersHelper.getLeftName()` for left-hand side of assignments (e.g. `exports.foo`).  
  - Visibility and type inferred (e.g. `module.exports` → public; `this` → public).  
  - Names and values are sanitized and length-limited for diagram readability.

So the structure is: **JS file → scope “classes” (functions, blocks) → properties and methods**, plus **file → file** relations for imports.

---

## 6. Data Model (In-Memory Database)

- **Classes:** Array of objects with at least: `key`, `name`, `fill`, `type`, `cluster`, `properties[]`, `methods[]`, and optionally `file`, `is_global`.
- **Relations:** Array of objects: `from`, `to`, `relationship` (e.g. `""`, `"composition"`, `"generalization"`), and optionally `cluster: true`.
- **Identified files:** List of `{ name, id, cluster }` used to resolve cross-file references (script/link/import).

All parsers read and write this same global state so that the graph is built from a single, consistent view of the application.

---

## 7. Graph Generation (DOT → SVG)

- **Input:** Options (e.g. experimental layout), `classes`, `relations` from the database.
- **DOT construction:**  
  - One **subgraph** per cluster (per file); nodes inside the cluster are the file’s classes (or the file itself if no inner structure).  
  - Each class is a DOT node with a **record-shaped label**: stereotype + name, then a list of properties, then methods (with `\l` for left alignment).  
  - Edges: from `relations`; cluster edges use `ltail`/`lhead` so that arrows go from cluster to cluster when `cluster === true`. Composition can use `arrowtail=diamond dir=back`.
- **Rendering:** The DOT string is passed to **Viz** (e.g. Graphviz-based renderer, often `viz.js`) to produce **SVG**.
- **Output:** SVG string is written to the user-supplied path (e.g. `graph.svg`).

---

## 8. CLI and Entry Point

- **Command:** `wavi <path/to/website> [path/to/result/graph.svg]`  
  Default output: `graph.svg` in the current directory.
- **Flow:** CLI normalizes paths, sets options (e.g. `EXPERIMENTAL` layout), then calls `wavi.analyze(options, website_folder, website_target)`.
- **Single run:** One analysis per invocation; the in-memory database is used only for that run.

---

## 9. Design Choices Summary

| Aspect | Choice |
|--------|--------|
| **Paradigm** | Reverse engineering: parse existing artifacts, no execution. |
| **Abstraction** | UML-like: “classes” = files + logical units; “relations” = references + composition. |
| **Inspiration** | Web Application Extension (WAE) for UML. |
| **Scope** | Static structure only (no runtime, no HTTP). |
| **Languages** | HTML, CSS, JavaScript (ES6, modules, classic scripts). |
| **Output** | Single SVG class diagram (DOT → Viz). |
| **State** | In-memory database; no persistent DB. |
| **Concurrency** | Parsers run in parallel per type (e.g. all CSS, all HTML, all JS) via `Promise.all`-style coordination. |
| **Path handling** | Relative paths resolved from the referring file’s directory; normalized for cross-platform. |

---

## 10. Limitations and Intended Use

- **Static analysis only:** No execution, no dynamic imports or runtime-loaded resources.
- **Path resolution:** Depends on file paths and naming; external or generated URLs may not match.
- **JavaScript:** Focus on structure (scopes, functions, variables, exports); not full type or control-flow analysis.
- **Purpose:** Documentation and structure recovery for developers, not replacement for runtime or security analysis.

---

This document summarizes the **goal** (reverse-engineer and document web app structure as a class diagram) and **methodology** (scan → identify → parse HTML/CSS/JS → store in shared DB → DOT → SVG) of the WAVI project.
