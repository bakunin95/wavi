## WAVI Mermaid Output Format

WAVI can emit a Mermaid `classDiagram` that mirrors the internal `classes` and `relations` model.

### Class conventions

- Each class becomes a Mermaid `class` with:
  - A stable **alias ID** derived from its file path or name.
  - A human-readable display name (usually the file path or scope name).
  - An optional first line stereotype: `«HTML»`, `«CSS»`, `«JavaScript»`, `«TypeScript»`, `«JSON»`, `«JS_SCOPE»`, etc.
  - Optional attributes such as `path: <file path>`.

Example:

```mermaid
classDiagram
    class "src/js/main.js" as File_src_js_main_js {
      «JavaScript»
      path: src/js/main.js
      +init()
      +render()
    }
```

### Relation conventions

- Relations come from the `relations` array and are rendered as Mermaid edges:
  - `*--` is used for composition (`relationship === "composition"`).
  - `-->` is used for other relationships.
- The edge label is the `relationship` string when present (e.g. `composition`, `generalization`).

Example:

```mermaid
classDiagram
    class "src/pages/index.html" as File_src_pages_index_html {
      «HTML»
      path: src/pages/index.html
    }

    class "src/js/main.js" as File_src_js_main_js {
      «JavaScript»
      path: src/js/main.js
    }

    File_src_pages_index_html --> File_src_js_main_js : generalization
```

### Viewing the Mermaid diagram

- **In your editor (recommended)**  
  - Open the generated `.mmd` file (for example `out/example.mmd`).  
  - Use a Mermaid/Markdown preview extension to render it (VS Code / Cursor both support this).

- **In Markdown docs**  
  - Wrap the diagram in a fenced Mermaid code block:

```mermaid
```mermaid
classDiagram
    class "src/js/main.js" as File_src_js_main_js {
      «JavaScript»
      path: src/js/main.js
    }
```
```

- **Mermaid Live Editor**  
  - Copy the `.mmd` contents and paste into the online Mermaid Live Editor to inspect or tweak the layout.

### CLI usage

- WAVI writes a `.mmd` diagram when requested:

```bash
wavi path/to/website graph.svg --mermaid
```

- Use the `--json-index` flag to also emit a compact `wavi-graph.json` (nodes and edges) next to the output.

### Optional image export (SVG/PNG)

WAVI itself focuses on generating `.mmd` text. If you want an image, you can use the official Mermaid CLI:

```bash
npm install -g @mermaid-js/mermaid-cli
mmdc -i out/example.mmd -o out/example.svg
```

You can also output PNG:

```bash
mmdc -i out/example.mmd -o out/example.png
```


