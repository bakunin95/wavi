"use strict";
// MCP stdio transport: newline-delimited JSON-RPC 2.0 over stdin/stdout.
// One JSON object per line in, one per line out. A notification (no id, or
// a notifications/* method) gets no reply. A line that is not JSON gets a
// -32700 parse error, not a crash. Pure IO around mcpServer.handleMessage;
// kept separate so the protocol logic stays testable without streams.

var handleMessage = require("./mcpServer").handleMessage;

function writeLine(output, obj) {
  output.write(JSON.stringify(obj) + "\n");
}

/**
 * Serve one MCP server over the given streams.
 * @param {Object} server - from mcpServer.createMcpServer
 * @param {stream.Readable} [input] - defaults to process.stdin
 * @param {stream.Writable} [output] - defaults to process.stdout
 * @returns {{ close: Function }} - close() ends the input side.
 */
function serveStdio(server, input, output) {
  input = input || process.stdin;
  output = output || process.stdout;
  var buffer = "";
  if (typeof input.setEncoding === "function") input.setEncoding("utf8");
  input.on("data", function (chunk) {
    buffer += String(chunk);
    var idx;
    while ((idx = buffer.indexOf("\n")) !== -1) {
      var line = buffer.slice(0, idx);
      buffer = buffer.slice(idx + 1);
      if (!line.trim()) continue;
      var msg;
      try {
        msg = JSON.parse(line);
      } catch (err) {
        writeLine(output, { jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error: " + err.message } });
        continue;
      }
      var response;
      try {
        response = handleMessage(server, msg);
      } catch (err) {
        response = { jsonrpc: "2.0", id: (msg && msg.id !== undefined) ? msg.id : null, error: { code: -32603, message: "Internal error: " + err.message } };
      }
      if (response) writeLine(output, response);
    }
  });
  return {
    close: function () {
      if (typeof input.destroy === "function") input.destroy();
    }
  };
}

module.exports = { serveStdio: serveStdio };
