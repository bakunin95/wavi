// Leaf module: no outgoing imports; optional Graphviz stub (not required when using mermaid-cli for SVG).
// Returns a simple SVG that embeds the DOT source as a comment.
module.exports = function Viz(dotSource /*, format */) {
  if (typeof dotSource !== "string") {
    dotSource = String(dotSource || "");
  }

  var escaped = dotSource
    .replace(/-->/g, "--&gt;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");

  return (
    '<?xml version="1.0" encoding="UTF-8"?>\n' +
    '<svg xmlns="http://www.w3.org/2000/svg" width="800" height="600">\n' +
    "  <!-- Graph rendering is not available in this stub.\n" +
    "       DOT source follows for use with an external Graphviz tool. -->\n" +
    "  <!--\n" +
    escaped +
    "\n  -->\n" +
    '  <text x="10" y="30" font-family="monospace" font-size="14">\n' +
    "    WAVI graph (DOT embedded in comment)\n" +
    "  </text>\n" +
    "</svg>\n"
  );
};

