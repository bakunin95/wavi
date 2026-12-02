"use strict";
// Exception helpers for trace responses (shared by the server and its tests).

function exceptionOf(s) {
  var a = (s && s.attributes) || {};
  var m = a["exception.message"];
  if (m === undefined || m === null || m === "") return null;
  var line = a["code.throw.lineno"];
  return {
    type: a["exception.type"] || null,
    message: String(m),
    stacktrace: a["exception.stacktrace"] ? String(a["exception.stacktrace"]) : null,
    file: a["code.throw.filepath"] || null,
    line: line === undefined || line === null ? null : line
  };
}

function traceException(root, list) {
  var ex = exceptionOf(root);
  if (ex) return ex;
  for (var i = 0; i < list.length; i++) {
    ex = exceptionOf(list[i]);
    if (ex) return ex;
  }
  return null;
}

module.exports = { exceptionOf: exceptionOf, traceException: traceException };
