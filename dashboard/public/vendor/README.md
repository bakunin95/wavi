# Vendored dashboard assets

The dashboard loads no code from the network. These four files are the
exact builds the page used to fetch from CDNs, pinned and committed here:

| File | Version | Source |
|---|---|---|
| `mermaid.min.js` | 11.17.2 | `node_modules/mermaid/dist/mermaid.min.js` (the version `@mermaid-js/mermaid-cli` already installs; copy it again after a mermaid upgrade) |
| `marked.min.js` | 4.3.0 | `node_modules/marked/marked.min.js` (copy it again after a marked upgrade) |
| `vis-data.min.js` | 7.1.9 | `https://unpkg.com/vis-data@7.1.9/standalone/umd/vis-data.min.js` |
| `vis-network.min.js` | 9.1.2 | `https://unpkg.com/vis-network@9.1.2/standalone/umd/vis-network.min.js` |

Fonts are the system stack (see `app.css`) — no Google Fonts. Refresh a
vendored file by replacing it with the same version's build and updating
this table; never point the page at a CDN again.
