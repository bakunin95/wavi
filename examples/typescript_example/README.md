# TypeScript example

This folder is a minimal example for running wavi on a project that contains **TypeScript** (`.ts`) and CSS/HTML.

## Structure

- `ts/` – TypeScript modules (`app.ts`, `utils.ts`, `service.ts`) with classes, types, and imports
- `css/style.css` – Styles
- `index.html` – Entry HTML

## Run wavi

From the **wavi repo root**:

```bash
npm run example:ts
```

Or with the CLI:

```bash
wavi examples/typescript_example examples/typescript_example/result/wavi.mmd --json --json-index --recommendations
```

Output is written to `examples/typescript_example/result/` (e.g. `wavi.mmd`, `wavi.svg`, `data.json`, `relations.json`, `wavi-graph.json`, `recommendation.md`).
