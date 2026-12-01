"use strict";
// Splits a set of nodes into communities by their links, using greedy modularity optimisation (the first
// phase of the Louvain method). Deterministic: nodes are visited in sorted order and ties go to the
// smaller label, so the same graph always gives the same split.

/**
 * @param {Array<{id: string|number, sort: string}>} nodes - sort is a stable key (e.g. the file path)
 * @param {Array<{from: string|number, to: string|number}>} edges - Links between the given nodes
 * @returns {Object<string, string>} node id -> community label (a node id that stands for the community)
 */
function detectCommunities(nodes, edges) {
  var ids = nodes.map(function (n) { return String(n.id); });
  var sortKey = {};
  nodes.forEach(function (n) { sortKey[String(n.id)] = n.sort; });
  var inSet = {};
  ids.forEach(function (i) { inSet[i] = true; });

  // Undirected weighted adjacency; parallel links add weight.
  var w = {};
  ids.forEach(function (i) { w[i] = {}; });
  edges.forEach(function (e) {
    var a = String(e.from);
    var b = String(e.to);
    if (a === b || !inSet[a] || !inSet[b]) return;
    w[a][b] = (w[a][b] || 0) + 1;
    w[b][a] = (w[b][a] || 0) + 1;
  });

  var k = {};
  var m2 = 0;
  ids.forEach(function (i) {
    k[i] = Object.keys(w[i]).reduce(function (s, j) { return s + w[i][j]; }, 0);
    m2 += k[i];
  });

  var com = {};
  var tot = {};
  ids.forEach(function (i) { com[i] = i; tot[i] = k[i]; });
  if (m2 === 0) return com;

  var order = ids.slice().sort(function (a, b) {
    var x = sortKey[a] || a;
    var y = sortKey[b] || b;
    return x < y ? -1 : x > y ? 1 : (a < b ? -1 : a > b ? 1 : 0);
  });

  for (var round = 0; round < 50; round++) {
    var moved = false;
    order.forEach(function (v) {
      var cv = com[v];
      var links = {};
      Object.keys(w[v]).forEach(function (u) {
        var cu = com[u];
        links[cu] = (links[cu] || 0) + w[v][u];
      });
      tot[cv] -= k[v];
      var best = cv;
      var bestGain = (links[cv] || 0) - tot[cv] * k[v] / m2;
      Object.keys(links).sort().forEach(function (c) {
        var gain = links[c] - tot[c] * k[v] / m2;
        if (gain > bestGain + 1e-9) {
          best = c;
          bestGain = gain;
        }
      });
      tot[best] += k[v];
      if (best !== cv) {
        com[v] = best;
        moved = true;
      }
    });
    if (!moved) break;
  }
  return com;
}

/**
 * Group node ids by community label. Groups are sorted by size (largest first), then by their first member.
 * @returns {Array<{ members: string[], hub: string }>} hub is the member with the most links inside the group
 */
function groupCommunities(com, nodes, edges) {
  var sortKey = {};
  nodes.forEach(function (n) { sortKey[String(n.id)] = n.sort; });
  var groups = {};
  Object.keys(com).forEach(function (id) {
    (groups[com[id]] = groups[com[id]] || []).push(id);
  });
  var degree = {};
  edges.forEach(function (e) {
    var a = String(e.from);
    var b = String(e.to);
    if (com[a] !== undefined && com[a] === com[b] && a !== b) {
      degree[a] = (degree[a] || 0) + 1;
      degree[b] = (degree[b] || 0) + 1;
    }
  });
  return Object.keys(groups).map(function (label) {
    var members = groups[label].sort(function (a, b) {
      var x = sortKey[a] || a;
      var y = sortKey[b] || b;
      return x < y ? -1 : x > y ? 1 : 0;
    });
    var hub = members.slice().sort(function (a, b) {
      return (degree[b] || 0) - (degree[a] || 0) || (sortKey[a] < sortKey[b] ? -1 : sortKey[a] > sortKey[b] ? 1 : 0);
    })[0];
    return { members: members, hub: hub };
  }).sort(function (a, b) {
    return b.members.length - a.members.length || (sortKey[a.members[0]] < sortKey[b.members[0]] ? -1 : 1);
  });
}

module.exports = { detectCommunities: detectCommunities, groupCommunities: groupCommunities };
