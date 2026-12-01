# Wavi static analysis recommendations

Summary: 53 finding(s) across 9 rule(s).

## Dead Code

- **dist/cjs-browser/uuid-bin.js**
  - No incoming imports and not an entry point. Remove if truly dead or document its purpose.

- **dist/cjs/uuid-bin.js**
  - No incoming imports and not an entry point. Remove if truly dead or document its purpose.

- **dist/esm-browser/uuid-bin.js**
  - No incoming imports and not an entry point. Remove if truly dead or document its purpose.

- **dist/esm/uuid-bin.js**
  - No incoming imports and not an entry point. Remove if truly dead or document its purpose.

## God File (High Cohesion Violation)

- **dist/cjs-browser/index.d.ts**
  - Split into smaller modules: 15 outgoing imports (limit 10).

- **dist/cjs-browser/index.js**
  - Split into smaller modules: 14 outgoing imports (limit 10).

- **dist/cjs/index.d.ts**
  - Split into smaller modules: 15 outgoing imports (limit 10).

- **dist/cjs/index.js**
  - Split into smaller modules: 14 outgoing imports (limit 10).

- **dist/esm-browser/index.d.ts**
  - Split into smaller modules: 15 outgoing imports (limit 10).

- **dist/esm-browser/index.js**
  - Split into smaller modules: 14 outgoing imports (limit 10).

- **dist/esm/index.d.ts**
  - Split into smaller modules: 15 outgoing imports (limit 10).

- **dist/esm/index.js**
  - Split into smaller modules: 14 outgoing imports (limit 10).

## Inconsistent Naming Convention

- Mixed styles detected: camelCase, kebab-case. Standardize per style guide. Examples: index.d.ts, index.js, max.d.ts

## Isolated Module (No Dependencies)

- **dist/cjs-browser/max.js**
  - Zero outgoing imports and not entry. Evaluate if needed or extract as library.

- **dist/cjs-browser/md5.js**
  - Zero outgoing imports and not entry. Evaluate if needed or extract as library.

- **dist/cjs-browser/native.js**
  - Zero outgoing imports and not entry. Evaluate if needed or extract as library.

- **dist/cjs-browser/nil.js**
  - Zero outgoing imports and not entry. Evaluate if needed or extract as library.

- **dist/cjs-browser/regex.js**
  - Zero outgoing imports and not entry. Evaluate if needed or extract as library.

- **dist/cjs-browser/rng.js**
  - Zero outgoing imports and not entry. Evaluate if needed or extract as library.

- **dist/cjs-browser/sha1.js**
  - Zero outgoing imports and not entry. Evaluate if needed or extract as library.

- **dist/cjs-browser/types.js**
  - Zero outgoing imports and not entry. Evaluate if needed or extract as library.

- **dist/cjs/max.js**
  - Zero outgoing imports and not entry. Evaluate if needed or extract as library.

- **dist/cjs/md5.js**
  - Zero outgoing imports and not entry. Evaluate if needed or extract as library.

- **dist/cjs/native.js**
  - Zero outgoing imports and not entry. Evaluate if needed or extract as library.

- **dist/cjs/nil.js**
  - Zero outgoing imports and not entry. Evaluate if needed or extract as library.

- **dist/cjs/regex.js**
  - Zero outgoing imports and not entry. Evaluate if needed or extract as library.

- **dist/cjs/rng.js**
  - Zero outgoing imports and not entry. Evaluate if needed or extract as library.

- **dist/cjs/sha1.js**
  - Zero outgoing imports and not entry. Evaluate if needed or extract as library.

- **dist/cjs/types.js**
  - Zero outgoing imports and not entry. Evaluate if needed or extract as library.

- **dist/esm-browser/max.js**
  - Zero outgoing imports and not entry. Evaluate if needed or extract as library.

- **dist/esm-browser/md5.js**
  - Zero outgoing imports and not entry. Evaluate if needed or extract as library.

- **dist/esm-browser/native.js**
  - Zero outgoing imports and not entry. Evaluate if needed or extract as library.

- **dist/esm-browser/nil.js**
  - Zero outgoing imports and not entry. Evaluate if needed or extract as library.

- **dist/esm-browser/regex.js**
  - Zero outgoing imports and not entry. Evaluate if needed or extract as library.

- **dist/esm-browser/rng.js**
  - Zero outgoing imports and not entry. Evaluate if needed or extract as library.

- **dist/esm-browser/sha1.js**
  - Zero outgoing imports and not entry. Evaluate if needed or extract as library.

- **dist/esm-browser/types.js**
  - Zero outgoing imports and not entry. Evaluate if needed or extract as library.

- **dist/esm/max.js**
  - Zero outgoing imports and not entry. Evaluate if needed or extract as library.

- **dist/esm/md5.js**
  - Zero outgoing imports and not entry. Evaluate if needed or extract as library.

- **dist/esm/native.js**
  - Zero outgoing imports and not entry. Evaluate if needed or extract as library.

- **dist/esm/nil.js**
  - Zero outgoing imports and not entry. Evaluate if needed or extract as library.

- **dist/esm/regex.js**
  - Zero outgoing imports and not entry. Evaluate if needed or extract as library.

- **dist/esm/rng.js**
  - Zero outgoing imports and not entry. Evaluate if needed or extract as library.

- **dist/esm/sha1.js**
  - Zero outgoing imports and not entry. Evaluate if needed or extract as library.

- **dist/esm/types.js**
  - Zero outgoing imports and not entry. Evaluate if needed or extract as library.

## Dense Import Cluster

- Dense subgraph with few external links. Consider a facade. Nodes: dist/cjs-browser/v1.js, dist/cjs-browser/v1ToV6.js, dist/cjs-browser/v3.d.ts, dist/cjs-browser/v3.js, dist/cjs-browser/v35.js

## Inconsistent Naming Across Layers

- Files under "cjs-browser/" use mixed naming (e.g. CssParser vs html.js). Standardize per style guide.

- Files under "cjs/" use mixed naming (e.g. CssParser vs html.js). Standardize per style guide.

- Files under "esm-browser/" use mixed naming (e.g. CssParser vs html.js). Standardize per style guide.

- Files under "esm/" use mixed naming (e.g. CssParser vs html.js). Standardize per style guide.

## Missing Domain Layer

- No dedicated domain/models/core layer; code is in parsers/, utils/, lib/. Consider a domain/ layer for business logic.

## Recommendation: Facade Pattern

- A set of related modules is imported by many clients with no single entry point. Provide a unified interface to a subsystem. Refactoring: Create a facade class that exposes high-level methods and encapsulates orchestration; clients depend only on the facade.

## Recommendation: Mediator Pattern

- Dense many-to-many imports with no central coordinator. Encapsulate how a set of objects interact; promote loose coupling. Refactoring: Create a mediator that references colleagues; colleagues communicate only with the mediator.
