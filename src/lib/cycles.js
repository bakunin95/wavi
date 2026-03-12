"use strict";

/**
 * Detect simple cycles in a directed graph given relations (from, to).
 * Returns an array of node ids that participate in at least one cycle.
 */
function findNodesInCycles(relations) {
  var adj = {};
  relations.forEach(function (rel) {
    if (!adj[rel.from]) adj[rel.from] = [];
    adj[rel.from].push(rel.to);
  });

  var inCycle = {};
  var visiting = {};
  var visited = {};

  function dfs(node, stack) {
    if (visiting[node]) {
      // found a back edge; mark all nodes in stack as in a cycle
      stack.forEach(function (n) { inCycle[n] = true; });
      inCycle[node] = true;
      return;
    }
    if (visited[node]) return;
    visited[node] = true;
    visiting[node] = true;
    stack.push(node);
    var neighbors = adj[node] || [];
    neighbors.forEach(function (next) {
      dfs(next, stack);
    });
    stack.pop();
    visiting[node] = false;
  }

  Object.keys(adj).forEach(function (node) {
    if (!visited[node]) dfs(node, []);
  });

  return Object.keys(inCycle);
}

module.exports = {
  findNodesInCycles: findNodesInCycles
};

