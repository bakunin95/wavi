# Wavi static analysis recommendations

Summary: 35 finding(s) across 5 rule(s).

## Dead Code

- **example/parse.js**
  - No incoming imports and not an entry point. Remove if truly dead or document its purpose.

- **test/all_bool.js**
  - No incoming imports and not an entry point. Remove if truly dead or document its purpose.

- **test/bool.js**
  - No incoming imports and not an entry point. Remove if truly dead or document its purpose.

- **test/dash.js**
  - No incoming imports and not an entry point. Remove if truly dead or document its purpose.

- **test/default_bool.js**
  - No incoming imports and not an entry point. Remove if truly dead or document its purpose.

- **test/dotted.js**
  - No incoming imports and not an entry point. Remove if truly dead or document its purpose.

- **test/kv_short.js**
  - No incoming imports and not an entry point. Remove if truly dead or document its purpose.

- **test/long.js**
  - No incoming imports and not an entry point. Remove if truly dead or document its purpose.

- **test/num.js**
  - No incoming imports and not an entry point. Remove if truly dead or document its purpose.

- **test/parse.js**
  - No incoming imports and not an entry point. Remove if truly dead or document its purpose.

- **test/parse_modified.js**
  - No incoming imports and not an entry point. Remove if truly dead or document its purpose.

- **test/proto.js**
  - No incoming imports and not an entry point. Remove if truly dead or document its purpose.

- **test/short.js**
  - No incoming imports and not an entry point. Remove if truly dead or document its purpose.

- **test/stop_early.js**
  - No incoming imports and not an entry point. Remove if truly dead or document its purpose.

- **test/unknown.js**
  - No incoming imports and not an entry point. Remove if truly dead or document its purpose.

- **test/whitespace.js**
  - No incoming imports and not an entry point. Remove if truly dead or document its purpose.

## Inconsistent Naming Convention

- Mixed styles detected: camelCase, snake_case. Standardize per style guide. Examples: parse.js, index.js, all_bool.js

## Isolated Module (No Dependencies)

- **example/parse.js**
  - Zero outgoing imports and not entry. Evaluate if needed or extract as library.

- **test/all_bool.js**
  - Zero outgoing imports and not entry. Evaluate if needed or extract as library.

- **test/bool.js**
  - Zero outgoing imports and not entry. Evaluate if needed or extract as library.

- **test/dash.js**
  - Zero outgoing imports and not entry. Evaluate if needed or extract as library.

- **test/default_bool.js**
  - Zero outgoing imports and not entry. Evaluate if needed or extract as library.

- **test/dotted.js**
  - Zero outgoing imports and not entry. Evaluate if needed or extract as library.

- **test/kv_short.js**
  - Zero outgoing imports and not entry. Evaluate if needed or extract as library.

- **test/long.js**
  - Zero outgoing imports and not entry. Evaluate if needed or extract as library.

- **test/num.js**
  - Zero outgoing imports and not entry. Evaluate if needed or extract as library.

- **test/parse.js**
  - Zero outgoing imports and not entry. Evaluate if needed or extract as library.

- **test/parse_modified.js**
  - Zero outgoing imports and not entry. Evaluate if needed or extract as library.

- **test/proto.js**
  - Zero outgoing imports and not entry. Evaluate if needed or extract as library.

- **test/short.js**
  - Zero outgoing imports and not entry. Evaluate if needed or extract as library.

- **test/stop_early.js**
  - Zero outgoing imports and not entry. Evaluate if needed or extract as library.

- **test/unknown.js**
  - Zero outgoing imports and not entry. Evaluate if needed or extract as library.

- **test/whitespace.js**
  - Zero outgoing imports and not entry. Evaluate if needed or extract as library.

## Inconsistent Naming Across Layers

- Files under "test/" use mixed naming (e.g. CssParser vs html.js). Standardize per style guide.

## Missing Domain Layer

- No dedicated domain/models/core layer; code is in parsers/, utils/, lib/. Consider a domain/ layer for business logic.
