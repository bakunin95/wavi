# Wavi static analysis recommendations

Summary: 29 finding(s) across 15 rule(s).

## Dead Code

- **preload.js**
  - No incoming imports and not an entry point. Remove if truly dead or document its purpose.

## God File (High Cohesion Violation)

- **index.js**
  - Split into smaller modules: 41 outgoing imports (limit 10).

## Hub (High Fan-In + Fan-Out)

- **classes/range.js**
  - High fan-in (12) and fan-out (7). Introduce abstractions or split.

## Cyclic Dependency

- Cycle: classes/range.js → classes/comparator.js. Break cycle (extract shared module, dependency inversion, or merge).

## Utility Class (Stateless)

- **Comparator**
  - Methods but no properties. Consider converting to module with exported functions.
  - Path: `classes/comparator.js`

- **Range**
  - Methods but no properties. Consider converting to module with exported functions.
  - Path: `classes/range.js`

- **SemVer**
  - Methods but no properties. Consider converting to module with exported functions.
  - Path: `classes/semver.js`

- **LRUCache**
  - Methods but no properties. Consider converting to module with exported functions.
  - Path: `internal/lrucache.js`

## Inconsistent Naming Convention

- Mixed styles detected: camelCase, kebab-case, PascalCase. Standardize per style guide. Examples: semver.js, comparator.js, index.js

## Isolated Module (No Dependencies)

- **internal/constants.js**
  - Zero outgoing imports and not entry. Evaluate if needed or extract as library.

- **internal/debug.js**
  - Zero outgoing imports and not entry. Evaluate if needed or extract as library.

- **internal/identifiers.js**
  - Zero outgoing imports and not entry. Evaluate if needed or extract as library.

- **internal/lrucache.js**
  - Zero outgoing imports and not entry. Evaluate if needed or extract as library.

- **internal/parse-options.js**
  - Zero outgoing imports and not entry. Evaluate if needed or extract as library.

## Dense Import Cluster

- Dense subgraph with few external links. Consider a facade. Nodes: classes/index.js, classes/semver.js, functions/coerce.js, internal/re.js, ranges/max-satisfying.js

## Poor Module Boundaries

- **Comparator**
  - Class "Comparator" (domain "comparator") lives under path suggesting "classe". May indicate wrong module ownership.
  - Path: `classes/comparator.js`

- **Range**
  - Class "Range" (domain "range") lives under path suggesting "classe". May indicate wrong module ownership.
  - Path: `classes/range.js`

- **SemVer**
  - Class "SemVer" (domain "sem") lives under path suggesting "classe". May indicate wrong module ownership.
  - Path: `classes/semver.js`

## Conceptual Clustering Mismatch

- **classes/range.js**
  - File mixes 2 distinct domain concepts (e.g. cache, parser, output). Split by single responsibility.

- **internal/parse-options.js**
  - File mixes 2 distinct domain concepts (e.g. cache, parser, output). Split by single responsibility.

## Inconsistent Naming Across Layers

- Files under "functions/" use mixed naming (e.g. CssParser vs html.js). Standardize per style guide.

- Files under "internal/" use mixed naming (e.g. CssParser vs html.js). Standardize per style guide.

- Files under "ranges/" use mixed naming (e.g. CssParser vs html.js). Standardize per style guide.

## Missing Domain Layer

- No dedicated domain/models/core layer; code is in parsers/, utils/, lib/. Consider a domain/ layer for business logic.

## Recommendation: Singleton or Module

- **Comparator**
  - Stateless class with high fan-in (5). Ensure a single instance or use a module if stateless. Refactoring: If state is needed, add private constructor and static getInstance(); if stateless, replace with a plain module exporting functions.
  - Path: `classes/comparator.js`

- **Range**
  - Stateless class with high fan-in (12). Ensure a single instance or use a module if stateless. Refactoring: If state is needed, add private constructor and static getInstance(); if stateless, replace with a plain module exporting functions.
  - Path: `classes/range.js`

- **SemVer**
  - Stateless class with high fan-in (16). Ensure a single instance or use a module if stateless. Refactoring: If state is needed, add private constructor and static getInstance(); if stateless, replace with a plain module exporting functions.
  - Path: `classes/semver.js`

## Recommendation: Facade Pattern

- A set of related modules is imported by many clients with no single entry point. Provide a unified interface to a subsystem. Refactoring: Create a facade class that exposes high-level methods and encapsulates orchestration; clients depend only on the facade.

## Recommendation: Mediator Pattern

- Dense many-to-many imports with no central coordinator. Encapsulate how a set of objects interact; promote loose coupling. Refactoring: Create a mediator that references colleagues; colleagues communicate only with the mediator.
