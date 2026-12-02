"use strict";

var assert = require("assert");
var server = require("../dashboard/trace-exceptions.js");

function span(id, attrs) {
  return { spanId: id, traceId: "t", attributes: attrs || {} };
}

describe("dashboard exception extraction", function () {
  it("returns null for spans without exception.message", function () {
    assert.strictEqual(server.exceptionOf(span("a")), null);
    assert.strictEqual(server.exceptionOf({}), null);
    assert.strictEqual(server.exceptionOf(span("a", { "exception.type": "Error" })), null);
  });

  it("maps exception attributes", function () {
    var ex = server.exceptionOf(span("a", {
      "exception.type": "TypeError",
      "exception.message": "boom",
      "exception.stacktrace": "TypeError: boom\n    at x",
      "code.throw.filepath": "/app/a.js",
      "code.throw.lineno": 12
    }));
    assert.deepStrictEqual(ex, {
      type: "TypeError", message: "boom", stacktrace: "TypeError: boom\n    at x", file: "/app/a.js", line: 12
    });
  });

  it("tolerates partial attributes", function () {
    var ex = server.exceptionOf(span("a", { "exception.message": "only" }));
    assert.deepStrictEqual(ex, { type: null, message: "only", stacktrace: null, file: null, line: null });
  });

  it("prefers the root span, then the first span with a message", function () {
    var root = span("r", { "exception.message": "root msg" });
    var a = span("a", { "exception.message": "first" });
    var b = span("b", { "exception.message": "second" });
    assert.strictEqual(server.traceException(root, [a, root, b]).message, "root msg");
    var plain = span("r2");
    assert.strictEqual(server.traceException(plain, [plain, a, b]).message, "first");
    assert.strictEqual(server.traceException(plain, [plain]), null);
  });
});
