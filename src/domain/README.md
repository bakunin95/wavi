# Domain layer

This directory documents the core business concepts used by the analyzer. Implementation lives in `lib/` and `parsers/`; this layer provides a single place to describe the domain model.

## Core concepts

- **Analysis run**: A single execution of the pipeline over a website folder (config load → scan → identify files → parse → write output). Orchestrated by `lib/analyzerMediator.js`.

- **File identity**: A file path plus its assigned type (html, css, js, etc.) and optional fill/cluster for the graph. Produced by `lib/fileIdentifier.js` (`identifyFiles`).

- **Parser contract**: A parser implements `{ name, extensions, parse }` (see `parsers/parserStrategy.js`). Built-in parsers (HTML, CSS, JavaScript) and plugins conform to this interface; the registry exposes them via `parsers/facade.js` (`getParsers`).

- **Graph model**: In-memory classes and relations (files, AST-derived classes, composition, jsImport, etc.). Managed by `lib/database.js` and consumed by `lib/graph.js` and `lib/recommendationEngine.js`.

These concepts are not instantiated as separate domain classes; they are embodied in the existing modules. This README serves as the domain glossary and entry point for where each concept is implemented.
