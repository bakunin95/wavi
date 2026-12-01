# `wavi mcp` — ask the graph instead of re-reading the codebase

The graph (`wavi-graph.json`) is the machine-readable half of the guardrail:
stable ids, one node per file plus members, every edge a real reference. The
MCP server exposes it to coding agents over stdio, so an agent answers
architecture questions from ground truth instead of guessing from memory —
or re-reading the whole tree on every question.

No hosting, no network, no LLM in the loop: the server only reads the graph
file and answers. If a file, route or dependency is not in the graph, the
tool says so instead of inventing one. If the graph is stale, regenerate it
first — a stale graph is worse than no graph.

## Start it

```bash
wavi src docs/architecture.mmd        # writes docs/wavi-graph.json next to the diagram
wavi mcp docs/wavi-graph.json         # stdio MCP server (default graph: ./wavi-graph.json)
```

Claude Code config (`~/.claude.json` or a repo `.mcp.json`):

```json
{
  "mcpServers": {
    "wavi": {
      "command": "wavi",
      "args": ["mcp", "docs/wavi-graph.json"]
    }
  }
}
```

The server speaks MCP over newline-delimited JSON-RPC 2.0: `initialize`,
`tools/list`, `tools/call`, `ping`, plus `notifications/*` (ignored, as the
spec requires). It answers `initialize` with protocol `2025-06-18` (or the
client's version if it is one the server knows). There are no other
dependencies — plain Node, no MCP SDK.

## Tools

| Tool | What it answers |
|---|---|
| `get_file_context` | What a file does and how it connects: capabilities, members it defines, what it references, what references it. |
| `get_dependents` | Which files depend on this file — direct, and transitive by default (with depth and the file it comes through). |
| `get_routes` | Every route the code defines (`app.get/post/...`): method, path, file, handler. Optional `file` limits it to one file. |
| `get_impact` | The blast radius of changing a file: direct and transitive dependents, what it itself depends on, the routes it defines. |
| `check_rules` | The graph against architecture rules (`forbid` / `noCycles` / `maxFanOut`). Rules inline (`rules`) or from a file (`rulesPath`); baseline inline (`baseline`) or from a file (`baselinePath`). |

All tools take a repo-relative path or a stable id (`file:src/db.js`). An
unknown file is an error that names the closest matches by basename, not a
silent empty answer.

Example — before editing `src/db.js`, an agent asks `get_impact` and gets
every file that would feel the change, with depths, instead of grepping.

## The brief: `wavi brief`

```bash
wavi brief docs/wavi-graph.json [AGENTS.md] [--stdout]
```

Generates an `AGENTS.md` brief from the graph: file/member/edge counts,
hubs (most references out, most depended-on), the route list, the MCP
server config, and the checks that must stay green (`--check`, `--rules`,
`wavi diff`). Claude Code reads `AGENTS.md` as well as `CLAUDE.md`, so one
file serves both. The brief is deterministic — regenerate it after big
changes instead of hand-editing it.

## The schema: `docs/wavi-graph.schema.json`

JSON Schema (draft 2020-12) for `wavi-graph.json`, `schemaVersion: 1`.
Nodes carry stable string ids (`file:<path>` for files,
`file:<path>#<type>:<name>` for members); edges carry stable ids built from
their endpoints plus relationship and label. The old positional numbers
survive as `key` on each node for readers that used them. See
`docs/DIFF_AND_RULES.md` for the id rules and the diff/rules that build on
them.
