# Wavi static analysis recommendations

Summary: 4 finding(s) across 3 rule(s).

## Dead Code

- **async/index.native.js**
  - No incoming imports and not an entry point. Remove if truly dead or document its purpose.

- **nanoid.js**
  - No incoming imports and not an entry point. Remove if truly dead or document its purpose.

## Isolated Module (No Dependencies)

- **nanoid.js**
  - Zero outgoing imports and not entry. Evaluate if needed or extract as library.

## Missing Domain Layer

- No dedicated domain/models/core layer; code is in parsers/, utils/, lib/. Consider a domain/ layer for business logic.
