# Wavi static analysis recommendations

Summary: 6 finding(s) across 2 rule(s).

## Dead Code

- **js/s.js**
  - No incoming imports and not an entry point. Remove if truly dead or document its purpose.

- **js/s1.js**
  - No incoming imports and not an entry point. Remove if truly dead or document its purpose.

- **js/sclass.js**
  - No incoming imports and not an entry point. Remove if truly dead or document its purpose.

## Isolated Module (No Dependencies)

- **js/s.js**
  - Zero outgoing imports and not entry. Evaluate if needed or extract as library.

- **js/s1.js**
  - Zero outgoing imports and not entry. Evaluate if needed or extract as library.

- **js/sclass.js**
  - Zero outgoing imports and not entry. Evaluate if needed or extract as library.
