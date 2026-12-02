# WAVI Mermaid output format

WAVI emits a Mermaid `classDiagram` from the internal model, and — with `--overview` — a second, summarised `flowchart`. The same model is also written as `data.json`, `relations.json`, `wavi-graph.json` and `<name>-report.md`.

## Overview (`--overview`)

`<name>-overview.mmd` is a `flowchart LR`: one node per file, files grouped in nested `subgraph`s by folder (a folder with subfolders nests them, so no single box holds dozens of files; root files stay outside any subgraph). Each node takes the shape of what it is — a database is a cylinder, a cache a stadium, a parser a parallelogram, everything else a plain box — and its colour marks the file type (blue script, green page, violet style, amber data). The node shows the file path, what the file is or does — its most concrete behaviour ("dialog alert — This is bar.js", "navigation b.html — internal page"), else its role ("database", "cache", "parser", "server", "config") or its type ("JavaScript", "CSS", "HTML") — then its functions and properties under plain `functions:` / `properties:` labels. How much each node shows is the detail level (`--overview-detail low|medium|high`): `low` is file + what it is; `medium` (default) lists functions and properties, 8 per section, then `+N more`; `high` lists them all, labelled, no cap. The same view renders as Markdown with `--overview-md` (`<name>-overview.md`: one section per file, grouped by folder, then the edges in plain English). The old `<name>-architecture.mmd` / `<name>-architecture.md` are still written as deprecated aliases, and `--architecture` / `--architecture-md` / `--architecture-detail` still work as flag aliases. When the analysed folder is inside a git repository with a GitHub remote, each node is a `click` link to the file on GitHub, pointing at `--git-ref` (default: the repo's default branch), never at the checked-out branch. It runs left-to-right, not top-to-bottom: in TD the source pages sat in ranks above the asset folders, so every cross edge spanned the whole height and the middle of the diagram was empty air. In LR the pages sit in a column on the left and the assets in columns on the right, edges stay short and horizontal, and the subgraphs stay compact. A `%%{init}` directive sets the spacing and keeps the diagram at its natural size (`useMaxWidth: false` — scaled-to-fit is unreadable on a big graph), and a header comment states the file and edge counts, the detail level, and the shapes and colours.

```mermaid
%%{init: {"flowchart": {"nodeSpacing": 16, "rankSpacing": 24, "htmlLabels": true, "useMaxWidth": false}}}%%
%% WAVI architecture — 8 files, 11 file-to-file edges. Detail: medium — file + what it is, labelled functions and properties (capped at 8 per section; the classDiagram lists everything). Every edge is a real reference in the code.
%% Shapes: [(...)] database · ([...]) cache · [/.../] parser — everything else is code. Colours mark the file type: blue script, green page, violet style, amber data.
flowchart LR
    File_a_html["<div style='text-align:left'>a.html<br/>navigation b.html — internal page</div>"]

    subgraph group_js["js"]
    File_js_s_js["<div style='text-align:left'>js/s.js<br/>dialog alert — This is bar.js<hr/>functions:<br/>showBar()</div>"]
    end

    File_a_html -->|links to| File_b_html
    File_a_html -->|loads script| File_js_s1_js
    click File_a_html "https://github.com/bakunin95/wavi/blob/master/es5/example/website_example/a.html"
    class File_a_html archHtml
```

Edges are the file-to-file relations, labelled in plain English:

| Label | Relationship | Meaning |
|---|---|---|
| `imports` | `jsImport` | import / require / re-export / dynamic import |
| `renders` | `renders` | JSX uses a component imported from the target |
| `loads script` | `htmlToJs` | `<script src>` |
| `loads stylesheet` | `htmlToCss` | `<link href>` |
| `links to` | `navigatesTo` | `<a href>` or `<area href>` to a scanned page |
| `submits to` | `submitsTo` | `<form action>` to a scanned page |
| `styles` | `styles` | stylesheet selector matches tags/classes/ids on the page |

Rules, so the view stays honest: `composition` edges are dropped (a file containing its own members is not architecture); member-to-member edges are lifted to their owning files and de-duplicated; self-edges are dropped; every node id is the same `File_<path>` id used in the class diagram, so the two views can be cross-checked against each other and against `wavi-graph.json`. The git remote comes from the `[remote "origin"]` section of `.git/config`, and the ref from `--git-ref` — or the repo's default branch (`refs/remotes/origin/HEAD`) when it is not given. The checked-out branch is never used, so a local run and CI produce the same links (CI checks out a detached HEAD, which used to drop the links entirely). When there is no GitHub remote or no resolvable ref, the diagram is written without click links. All of it is read from disk — no git binary, no network.

`--check` compares the committed architecture file with a fresh generation, exactly like the class diagram.

## Class conventions

Each class becomes a Mermaid `class` with:

- a stable **alias ID** derived from its file path or name;
- a human-readable display name (usually the file path, selector, object or scope name);
- a stereotype: `«HTML»`, `«CSS»`, `«JavaScript»`, `«TypeScript»`, `«JSON»`, `«OBJECT»`, etc.;
- for detail views, **behaviour facts** first, then properties and methods.

```mermaid
classDiagram
    class File_src_js_app_js["src/js/app.js"] {
      «JavaScript»
      +network POST — /api/users
      +event click — #save
      +init()
      +render()
    }
```

A capability line is `kind name — detail`, read from the static model. `--no-detail` hides properties, methods and capability lines but keeps the file and unit boxes.

Files in a folder are grouped in a `namespace dir_<folder>` block. Files at the analysed root stay outside any namespace. `html`, `head`, `body` and empty CSS rules are not drawn.

## Relation conventions

Edges come from the `relations` array. The label is the relation type:

| Mermaid edge | Relationship | Meaning |
|---|---|---|
| `*--` | `composition` | contains (file → element/rule/scope/class) |
| `-->` | `jsImport` | import / require / re-export / dynamic import |
| `-->` | `renders` | JSX uses a component imported from the target |
| `-->` | `htmlToJs` | `<script src>` |
| `-->` | `htmlToCss` | `<link href>` |
| `-->` | `navigatesTo` | `<a href>` or `<area href>` to a scanned page |
| `-->` | `submitsTo` | `<form action>` to a scanned page |
| `-->` | `styles` | stylesheet selector matches tags/classes/ids on the page |

```mermaid
classDiagram
    class File_src_pages_index_html["src/pages/index.html"] {
      «HTML»
      +navigation about.html — internal page
    }

    class File_src_js_app_js["src/js/app.js"] {
      «JavaScript»
      +network GET — /api/me
      +init()
    }

    File_src_pages_index_html --> File_src_js_app_js : htmlToJs
    File_src_pages_index_html --> File_src_pages_about_html : navigatesTo
```

The full legend and the per-language contract are in [SEMANTICS.md](SEMANTICS.md).

## Viewing the diagram

- **In your editor (recommended).** Open the generated `.mmd` and use a Mermaid/Markdown preview extension (VS Code / Cursor).
- **In Markdown docs.** Wrap the diagram in a fenced `mermaid` code block.
- **Mermaid Live Editor.** Paste the `.mmd` contents at <https://mermaid.live>.
- **Standalone page.** Pass `--html` to write a page that draws the diagram and lets you pan and zoom.

## CLI usage

```bash
wavi path/to/website graph.mmd
```

This writes `graph.mmd`, `graph-report.md` and, by default, the JSON files. Use `--no-report` to skip the report, `--no-detail` for the short diagram, and `--check` in CI.

## Optional image export

WAVI renders an `.svg` with mermaid-cli when it is installed:

```bash
npm install -g @mermaid-js/mermaid-cli
npx puppeteer browsers install chrome   # mmdc needs a Chrome binary; without it, it fails with "Could not find Chrome"
mmdc -i graph.mmd -o graph.svg
```

Use `--no-svg` to skip rendering. PNG export is also available from mermaid-cli (`-o graph.png`).
