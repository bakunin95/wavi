# Wavi static analysis recommendations

Summary: 6 finding(s) across 2 rule(s).

## Dead Code

- **d:/git/wavi/es5/example/website_example/js/s1.js**
  - No incoming imports and not an entry point. Remove if truly dead or document its purpose.

- **d:/git/wavi/es5/example/website_example/js/s.js**
  - No incoming imports and not an entry point. Remove if truly dead or document its purpose.

- **d:/git/wavi/es5/example/website_example/js/sclass.js**
  - No incoming imports and not an entry point. Remove if truly dead or document its purpose.

## Isolated Module (No Dependencies)

- **d:/git/wavi/es5/example/website_example/js/s1.js**
  - Zero outgoing imports and not entry. Evaluate if needed or extract as library.

- **d:/git/wavi/es5/example/website_example/js/s.js**
  - Zero outgoing imports and not entry. Evaluate if needed or extract as library.

- **d:/git/wavi/es5/example/website_example/js/sclass.js**
  - Zero outgoing imports and not entry. Evaluate if needed or extract as library.
