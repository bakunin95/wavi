# WAVI Web Application Viewer 2 (Node.js)

Generate a svg class diagram (and optional Mermaid text diagram) for your node.js web application.

WAVI is intended for developers who wish to document their web application or as a reverse engineering tool to recover 
the structure of a web application.

Web applications pose unique challenges when it comes to understanding and maintaining their heterogeneous structures, which often involve complex interactions between elements from different languages. Accurate and up-to-date documentation is rarely available and this calls for the proposal of reverse engineering approaches for the recovery and representation of such structures. The proposed package presents our ongoing work on Web Application Viewer (WAVI), a tool able to reverse engineer a web application's structure.


## Installation

Install WAVI globally using npm (requires Node 18+):

```bash
npm install -g wavi
```

In Ubuntu, add sudo if needed:

```bash
sudo npm install -g wavi
```

## Usage in your terminal (CLI)

The first argument is the path to the website to be analyzed and the second argument is the path where the SVG graph will be generated.

```bash
wavi path/to/website path/to/resultfile/graph.svg
```

Example:

```bash
wavi website/example result/example.svg
```

### Options

- `--config <path>` — Path to `wavi.config.json`
- `--output`, `-o <path>` — Output SVG path (overrides positional argument)
- `--json` — Write `data.json` and `relations.json` next to the output SVG
- `--dot` — Write a `.dot` file (Graphviz) next to the output SVG
- `--mermaid` — Write a Mermaid `.mmd` diagram next to the output SVG
- `--json-index` — Write a compact `wavi-graph.json` (nodes/edges) next to the output SVG
- `--no-cache` — Disable file hash cache (re-parse all files)
- `--progress` — Show parsing progress
- `--help`, `-h` — Show help

### Configuration file

You can add a `wavi.config.json` in your project root or pass `--config path/to/wavi.config.json`:

```json
{
  "extensions": ["js", "html", "css"],
  "excludeDirs": ["node_modules", "dist", "vendor"],
  "includeNodeModules": false
}
```

- **extensions** — File extensions to scan (default: `["js", "html", "css"]`)
- **excludeDirs** — Directory names to exclude (default: `["node_modules"]`)
- **includeNodeModules** — If `true`, do not exclude `node_modules` (default: `false`)

## In Ubuntu: 

Make sure you add /usr/local/bin to your environment variable PATH or use absolute path to wavi.
If you use nodejs instead of node you will get this error:

```
"node\r": No such file or directory
```

You can run wavi this way using nodejs keyword and you can also use the absolute path to wavi:

    $ nodejs /usr/local/bin/wavi /path/to/website graph.svg


## Example

![Example](/es5/example/graph.jpg?raw=true "Example")


[More at the wavi blog](https://blogwavi.wordpress.com/)

## Plugins and extensibility

Parsers are modular and can be extended via plugins. A plugin exports an object with:

- `name` — parser name
- `extensions` — array of file extensions it handles
- `parse(fileOrClass)` — async function that adds classes/relations to the in-memory database

List plugin modules in `plugins` in `wavi.config.json`.

## Clickable diagrams

Nodes in the generated SVG include a `URL` pointing to the underlying file path. When opened in an SVG-aware viewer that supports links, you can click on nodes to jump to files.


## Contributions

This is a pproject to help developers generate quality class diagram. WAVI is in development and all contributions are welcomed.
For more info on the project contact me at jugle66@hotmail.com

**Code style:** File names use camelCase; exported functions use camelCase; legacy class names use PascalCase until refactored.


## License

The MIT License (MIT)
Copyright (c) 2014 Bakunin95
Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:
The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.
THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
