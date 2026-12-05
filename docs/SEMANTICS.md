# What the diagram documents

WAVI reads static code and records two different things:

1. **Structure** — which files, elements, rules, scopes and members exist, and what contains what.
2. **Behaviour and role** — what a file *does*: where a page navigates, what a script calls, which pages a stylesheet actually styles.

The class diagram is the structural view. The `<name>-report.md` file written next to it is the behavioural view. Both come from the same model and both are deterministic.

WAVI never runs the application. A fact is recorded only when it is visible in the source; it is never inferred from runtime behaviour.

## The box

A box is either a **file** (`is_global`) or a **unit inside a file**.

| Box | Meaning |
|---|---|
| `a.html` | one HTML page |
| `p` under `css/a.css` | one CSS rule, named by its selector |
| `fooClass` under `js/app.js` | one object literal, class, interface, enum or type alias |
| `body` under `js/app.js` | one function or module-scope variable |
| `«JavaScript»`, `«CSS»`, `«HTML»`, `«OBJECT»` | the stereotype of the box |

Files at the analysed root are drawn at the top level. Files inside a folder are grouped in a Mermaid `namespace` named after that folder.

## What each language contributes

### HTML

| Extracted | Not extracted |
|---|---|
| Page title and `lang` | Rendered content and text copy |
| `<a href>` and `<area href>` as `navigatesTo` edges to scanned pages | External URLs as nodes (they are recorded as capabilities only) |
| `<form action method>` as `submitsTo` edges to scanned pages | Server-side form handling |
| `<script src>` and `<link href>` as assets and `htmlToJs` / `htmlToCss` edges | Scripts loaded at runtime, by a bundler, or by a service worker |
| Inline `<script>` and `<style>` as capabilities with a one-line preview | The body of inline scripts and styles |
| Tags, classes and ids used by the page (for stylesheet matching) | The full DOM tree; `html`, `head` and `body` are not drawn |
| Elements that contain other elements (as classes with `composition`) | Text nodes, comments, ARIA and accessibility semantics |

`html`, `head` and `body` are transparent on purpose: every page has them, so drawing them adds boxes without adding information. Their children are still read.

### CSS

| Extracted | Not extracted |
|---|---|
| Each non-empty rule as a class, named by its selector | The cascade, specificity or computed style |
| Declarations as properties, with values kept intact (`#ccc`, `url(...)`, quotes) | Whether a declaration wins in the browser |
| Custom properties (`--brand`) as design tokens | Token usage outside CSS |
| `@media` blocks and their rules | Which breakpoint actually applies at runtime |
| `@import` targets as capabilities | Loaded fonts, images and other URL assets |
| `styles` edges to pages whose tags/classes/ids match the selector | Selectors built at runtime or added by JavaScript |

Empty rules are not drawn. A stylesheet that no scanned page links gets an `orphan` capability and a note in the report.

### JavaScript and TypeScript

| Extracted | Not extracted |
|---|---|
| Imports, requires, re-exports and dynamic `import()` as `jsImport` edges | Whether the import is used at runtime, or tree-shaken away |
| Top-level functions, variables, classes, interfaces, enums and type aliases | Local variables inside functions (they are not module state) |
| Object literals as classes with their methods and values | Prototype mutation and dynamically added members |
| Exports and the module format (`ES module` / `CommonJS`) | Whether an export is reached by an entry point |
| `alert` / `confirm` / `prompt` as dialogs | The content the user sees |
| `fetch`, `axios`, XHR, WebSocket and `sendBeacon` as network calls | Request/response shapes; no OpenAPI inference |
| `addEventListener` and `.on()` as events, with the probable target | Event flow, propagation or listener removal |
| `localStorage`, `sessionStorage` and `document.cookie` as storage | Values written at runtime |
| `setTimeout`, `setInterval`, animation frames as timers | Execution order or delays that are computed |
| `document.querySelector` and friends as DOM access | The matched element at runtime |
| Express/Fastify/Hono-style `app.get("/path")` and friends as routes | Middleware order and request handling |
| `useState`, `useEffect` and other `use*` calls as hooks | Hook rules and state transitions |
| Functions and classes returning JSX as components; JSX usage as `renders` edges | Props, context and rendered output |
| `process.env.NAME` as environment reads | Values of environment variables |
| JSX child components imported from another file, as `renders` edges | Component libraries resolved from `node_modules` (not scanned) |

A file with no observable behaviour is reported as "declarations only". That is a useful fact: the diagram used to make such a file look identical to one that calls `fetch`.

**Import resolution.** Relative imports resolve against the importing file, trying `.ts` / `.tsx` / `.js` / `.jsx` and an `index` file in the directory. Non-relative imports resolve through the project's `tsconfig.json` (or `jsconfig.json` when there is no tsconfig): `compilerOptions.paths` patterns — `@/*` to `./src/*`, exact mappings, multi-target lists in order, longest matching prefix first — and a bare specifier against an explicitly declared `baseUrl`. `extends` chains are followed, with a child's `paths` replacing the base's, as TypeScript does. Package imports (`react`, `lodash`) never resolve to project files. Editing the tsconfig invalidates the `.wavi` cache snapshot, so a changed alias re-resolves on the next run.

## Edge legend

| Edge | From → to | Meaning |
|---|---|---|
| `composition` | file → member | the file contains the element, rule, scope or class |
| `jsImport` | script → script | `import`, `require`, `export ... from`, `import()` or AMD `define([...])` |
| `renders` | script → script | JSX uses a component imported from the target file |
| `htmlToJs` | page → script | `<script src>` |
| `htmlToCss` | page → stylesheet | `<link href>` |
| `navigatesTo` | page → page | `<a href>` or `<area href>` to a scanned page |
| `submitsTo` | page → page | `<form action>` to a scanned page |
| `styles` | stylesheet → page | the page uses a tag, class or id that one of the stylesheet's selectors targets |

`wavi-graph.json` edges carry the same `relationship` values. `data.json` and `relations.json` keep the same model in tree and flat form.

## Capability legend

Capabilities are small records `{ kind, name, detail, line }` attached to a file. They are written to `data.json`, `wavi-graph.json` and the report; only behavioural kinds are drawn in the diagram.

| Kind | Example | Where it comes from |
|---|---|---|
| `page` | `Demo (lang=en)` | `<title>`, `<html lang>` |
| `navigation` | `b.html — internal page` | `<a href>` / `<area href>` |
| `form` | `POST — /search` | `<form action method>` |
| `asset` | `stylesheet — css/app.css` | `<link href>` / `<script src>` |
| `inlineScript`, `inlineStyle` | `bootstrap — fetch("/boot")` | inline `<script>` / `<style>` |
| `stylesheet` | `12 rules` | CSS file |
| `selector` | `.card:hover` | CSS rule |
| `token` | `--brand — #0af` | CSS custom property |
| `media` | `(max-width: 600px)` | `@media` |
| `styles` | `pages — 3` | post-parse stylesheet/page matching |
| `orphan` | `stylesheet — not linked from a scanned page` | post-parse reachability |
| `dialog` | `alert — Saved` | `alert`, `confirm`, `prompt` |
| `network` | `POST — /api/users` | `fetch`, `axios`, XHR, WebSocket |
| `event` | `click — button#save` | `addEventListener`, `.on()` |
| `storage` | `localStorage.setItem — token` | Web Storage, cookies |
| `timer` | `setTimeout — 500ms` | timers and animation frames |
| `dom` | `querySelector — #save` | DOM lookups |
| `navigation` (JS) | `location — /login` | `location`, `window.open` |
| `route` | `GET /api/users` | Express/Fastify/Hono-style route registration |
| `component` | `App` | a function or class returning JSX |
| `render` | `Card — ./Card.jsx` | JSX component usage |
| `hook` | `useState` | `use*` calls |
| `env` | `NODE_ENV` | `process.env.NAME` |
| `export` | `save` | named/default exports |
| `module` | `ES module` / `CommonJS` | module syntax |
| `object` | `api — 4 members` | module-level object literal |

Line numbers are the line of the call or declaration that produced the fact, when the parser provides one. They are stable for unchanged source.

## The report

`wavi <folder> <output>.mmd` writes `<output>-report.md` next to the diagram:

- **At a glance**: counts per kind.
- **Pages**: title, navigation, forms, loaded scripts and stylesheets, inline code.
- **Scripts**: a one-sentence "Does:" summary, every behavioural fact with its line, exports, imports and importers.
- **Stylesheets**: rule count, design tokens, breakpoints, the pages it styles, and orphan status.
- **Relations**: counts per edge kind.

Disable it with `--no-report`.

## Determinism and CI

The model is organised by content, and paths are relative to the analysed folder. Two machines produce the same `.mmd`, the same report and the same JSON. `--check` compares the committed `.mmd` with a fresh generation; the report is not part of the check.

## What WAVI deliberately does not do

- Run the application, a bundler, a dev server or a browser.
- Resolve imports through `node_modules`, aliases or bundler configuration.
- Type-check, evaluate expressions or infer data flow.
- Guess design patterns, intent or business rules from names.
- Replace runtime, security or dependency analysis.

For those, use the type checker, the bundler and dedicated security tools. WAVI documents the architecture that is visible in the source, and keeps the document honest in CI.
