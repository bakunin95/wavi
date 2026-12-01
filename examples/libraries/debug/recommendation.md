# Wavi static analysis recommendations

Summary: 2 finding(s) across 2 rule(s).

## Isolated Module (No Dependencies)

- **src/common.js**
  - Zero outgoing imports and not entry. Evaluate if needed or extract as library.

## Conceptual Clustering Mismatch

- **src/node.js**
  - File mixes 2 distinct domain concepts (e.g. cache, parser, output). Split by single responsibility.
