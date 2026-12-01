"use strict";
// Minimal ESTree walker. Replaces acorn-walk, which cannot walk the TypeScript nodes that oxc-parser returns.
// Works on any ESTree-shaped AST. Visitors run after a node's children, as acorn-walk's simple() does.

var SKIP_KEYS = { parent: true, loc: true };

function isNode(value) {
  return value !== null && typeof value === "object" && typeof value.type === "string";
}

/** Direct child nodes of a node, in property order. */
function childNodes(node) {
  var out = [];
  Object.keys(node).forEach(function (key) {
    if (SKIP_KEYS[key]) return;
    var value = node[key];
    if (Array.isArray(value)) {
      value.forEach(function (item) {
        if (isNode(item)) out.push(item);
      });
    } else if (isNode(value)) {
      out.push(value);
    }
  });
  return out;
}

/**
 * Call visitors[node.type](node) for every node, children first.
 * @param {Object} root - AST node
 * @param {Object} visitors - map of node type -> function(node)
 */
function simple(root, visitors) {
  (function visit(node) {
    childNodes(node).forEach(visit);
    var fn = visitors[node.type];
    if (fn) fn(node);
  })(root);
}

/**
 * Like simple(), but the visitor also receives the ancestor chain (outermost first, ending with the node itself).
 * @param {Object} root
 * @param {Object} visitors - map of node type -> function(node, ancestors)
 */
function ancestor(root, visitors) {
  var stack = [];
  (function visit(node) {
    stack.push(node);
    var fn = visitors[node.type];
    if (fn) fn(node, stack.slice());
    childNodes(node).forEach(visit);
    stack.pop();
  })(root);
}

module.exports = { simple: simple, ancestor: ancestor, childNodes: childNodes, isNode: isNode };
