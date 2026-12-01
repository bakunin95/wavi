# Wavi static analysis recommendations

Summary: 11 finding(s) across 6 rule(s).

## Dead Code

- **d:/git/wavi/examples/typescript_example/ts/app.ts**
  - No incoming imports and not an entry point. Remove if truly dead or document its purpose.

- **d:/git/wavi/examples/typescript_example/ts/utils.ts**
  - No incoming imports and not an entry point. Remove if truly dead or document its purpose.

- **d:/git/wavi/examples/typescript_example/ts/service.ts**
  - No incoming imports and not an entry point. Remove if truly dead or document its purpose.

## Utility Class (Stateless)

- **App**
  - Methods but no properties. Consider converting to module with exported functions.
  - Path: `D:/Git/wavi/examples/typescript_example/ts/app.ts`

- **Service**
  - Methods but no properties. Consider converting to module with exported functions.
  - Path: `D:/Git/wavi/examples/typescript_example/ts/service.ts`

## Inconsistent Naming Convention

- Mixed styles detected: camelCase, PascalCase. Standardize per style guide. Examples: index.html, style.css, app.ts

## Isolated Module (No Dependencies)

- **d:/git/wavi/examples/typescript_example/ts/app.ts**
  - Zero outgoing imports and not entry. Evaluate if needed or extract as library.

- **d:/git/wavi/examples/typescript_example/ts/utils.ts**
  - Zero outgoing imports and not entry. Evaluate if needed or extract as library.

- **d:/git/wavi/examples/typescript_example/ts/service.ts**
  - Zero outgoing imports and not entry. Evaluate if needed or extract as library.

## Conceptual Clustering Mismatch

- **d:/git/wavi/examples/typescript_example/ts/utils.ts**
  - File mixes 2 distinct domain concepts (e.g. cache, parser, output). Split by single responsibility.

## Poor Domain Naming

- **Service**
  - Generic method name: "publicrun()". Use domain-specific names.
  - Path: `D:/Git/wavi/examples/typescript_example/ts/service.ts`
