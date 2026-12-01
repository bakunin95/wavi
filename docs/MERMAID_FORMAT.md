# WAVI Mermaid output format

WAVI emits a Mermaid `classDiagram` from the internal model. The same model is also written as `data.json`, `relations.json`, `wavi-graph.json` and `<name>-report.md`.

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
mmdc -i graph.mmd -o graph.svg
```

Use `--no-svg` to skip rendering. PNG export is also available from mermaid-cli (`-o graph.png`).
