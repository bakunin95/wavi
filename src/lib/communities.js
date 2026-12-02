"use strict";
// Splits a set of nodes into communities by their links, using modularity optimisation
// (the Louvain method: local moving, then aggregation of each community into one node,
// repeated until the split stops improving).
//
// Deterministic: nodes are visited in sorted order, ties go to the smaller label, and
// community labels are canonicalised to the smallest member. The same graph therefore
// always gives the same split, whatever order the caller passes the nodes and edges in.
// That matters here: the split is written to disk and compared in CI.

var EPSILON = 1e-9;
var MAX_LEVELS = 12;

function compareStrings(a, b) {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Build an undirected weighted adjacency map. Parallel links add weight; self-links are ignored.
 * @param {Array<string>} ids
 * @param {Array<{from: string|number, to: string|number}>} edges
 * @returns {Object<string, Object<string, number>>} weight[a][b] (both directions)
 */
function buildWeights(ids, edges) {
  var inSet = {};
  ids.forEach(function (id) { inSet[id] = true; });
  var w = {};
  ids.forEach(function (id) { w[id] = {}; });
  edges.forEach(function (edge) {
    var a = String(edge.from);
    var b = String(edge.to);
    if (a === b || !inSet[a] || !inSet[b]) return;
    // Edges may carry a weight. The default is one per link, so existing callers are unchanged.
    var weight = typeof edge.weight === "number" && edge.weight > 0 ? edge.weight : 1;
    w[a][b] = (w[a][b] || 0) + weight;
    w[b][a] = (w[b][a] || 0) + weight;
  });
  return w;
}

/** Weighted degree of every node, including self-loops (the diagonal counts for aggregation). */
function degrees(ids, w) {
  var k = {};
  var m2 = 0;
  ids.forEach(function (id) {
    var total = w[id][id] || 0;
    Object.keys(w[id]).forEach(function (other) { total += w[id][other]; });
    k[id] = total;
    m2 += total;
  });
  return { k: k, m2: m2 };
}

/**
 * One Louvain level: move each node to the neighbouring community that improves modularity.
 * @returns {Object<string, string>} node id -> community label (a node id)
 */
function localMove(ids, w, k, m2, sortKey) {
  var com = {};
  var tot = {};
  ids.forEach(function (id) { com[id] = id; tot[id] = k[id]; });
  if (m2 === 0) return com;

  var order = ids.slice().sort(function (a, b) {
    return compareStrings(sortKey[a] || a, sortKey[b] || b) || compareStrings(a, b);
  });

  for (var round = 0; round < 100; round++) {
    var moved = false;
    for (var i = 0; i < order.length; i++) {
      var v = order[i];
      var own = com[v];
      var links = {};
      Object.keys(w[v]).forEach(function (u) {
        if (u === v) return;
        var cu = com[u];
        links[cu] = (links[cu] || 0) + w[v][u];
      });
      // Take v out of its community, then look for a better one.
      tot[own] -= k[v];
      var best = own;
      var bestGain = (links[own] || 0) - tot[own] * k[v] / m2;
      Object.keys(links).sort(compareStrings).forEach(function (c) {
        var gain = links[c] - tot[c] * k[v] / m2;
        if (gain > bestGain + EPSILON) {
          best = c;
          bestGain = gain;
        }
      });
      tot[best] += k[v];
      if (best !== own) {
        com[v] = best;
        moved = true;
      }
    }
    if (!moved) break;
  }
  return com;
}

/**
 * Collapse each community of `com` into a single node for the next level.
 * Internal weight becomes the diagonal (counted twice, so that Σ degree = 2m is preserved).
 */
function aggregate(ids, w, com, sortKey) {
  var labels = {};
  ids.forEach(function (id) { labels[com[id]] = true; });
  var newIds = Object.keys(labels).sort(function (a, b) {
    return compareStrings(sortKey[a] || a, sortKey[b] || b) || compareStrings(a, b);
  });
  var nw = {};
  newIds.forEach(function (id) { nw[id] = {}; });

  for (var i = 0; i < ids.length; i++) {
    var a = ids[i];
    if (w[a][a]) nw[com[a]][com[a]] = (nw[com[a]][com[a]] || 0) + w[a][a];
    for (var j = i + 1; j < ids.length; j++) {
      var b = ids[j];
      var weight = w[a][b];
      if (!weight) continue;
      var ca = com[a];
      var cb = com[b];
      if (ca === cb) {
        nw[ca][ca] = (nw[ca][ca] || 0) + 2 * weight;
      } else {
        nw[ca][cb] = (nw[ca][cb] || 0) + weight;
        nw[cb][ca] = (nw[cb][ca] || 0) + weight;
      }
    }
  }
  return { ids: newIds, w: nw };
}

/** Give every community the label of its smallest member, so labels do not depend on visit order. */
function canonicalise(com, ids, sortKey) {
  var smallest = {};
  ids.forEach(function (id) {
    var label = com[id];
    var key = sortKey[id] || id;
    if (!smallest[label] || compareStrings(key, smallest[label]) < 0) smallest[label] = key;
  });
  var out = {};
  ids.forEach(function (id) { out[id] = smallest[com[id]]; });
  return out;
}

/**
 * Modularity of a split: Q = Σ_c (internal_c/2m − (degree_c/2m)²).
 * 0 means no better than one community; higher is a stronger split.
 * @param {Object<string, string>} com - node id -> community label
 * @param {Array<string>} ids - node ids
 * @param {Array<{from: string|number, to: string|number}>} edges - undirected links between the ids
 */
function modularity(com, ids, edges) {
  var w = buildWeights(ids, edges);
  var d = degrees(ids, w);
  if (d.m2 === 0) return 0;
  var internal = {};
  var total = {};
  ids.forEach(function (id) {
    total[com[id]] = (total[com[id]] || 0) + d.k[id];
  });
  for (var i = 0; i < ids.length; i++) {
    var a = ids[i];
    for (var j = i + 1; j < ids.length; j++) {
      var b = ids[j];
      if (com[a] !== com[b] || !w[a][b]) continue;
      internal[com[a]] = (internal[com[a]] || 0) + 2 * w[a][b];
    }
  }
  var q = 0;
  Object.keys(total).forEach(function (label) {
    var share = total[label] / d.m2;
    q += (internal[label] || 0) / d.m2 - share * share;
  });
  return q;
}

/**
 * @param {Array<{id: string|number, sort: string}>} nodes - sort is a stable key (e.g. the file path)
 * @param {Array<{from: string|number, to: string|number}>} edges - Links between the given nodes
 * @returns {Object<string, string>} node id -> community label (the smallest member's id)
 */
function detectCommunities(nodes, edges) {
  var ids = nodes.map(function (n) { return String(n.id); });
  var sortKey = {};
  nodes.forEach(function (n) { sortKey[String(n.id)] = n.sort; });
  var w = buildWeights(ids, edges);

  var levelIds = ids.slice();
  var levelW = w;
  var mapping = {};
  ids.forEach(function (id) { mapping[id] = id; });

  for (var level = 0; level < MAX_LEVELS; level++) {
    var d = degrees(levelIds, levelW);
    var com = localMove(levelIds, levelW, d.k, d.m2, sortKey);
    var changed = levelIds.some(function (id) { return com[id] !== id; });
    if (!changed) break;
    levelIds.forEach(function (id) { mapping[id] = com[mapping[id]]; });
    var next = aggregate(levelIds, levelW, com, sortKey);
    if (next.ids.length === levelIds.length) break;
    levelIds = next.ids;
    levelW = next.w;
  }
  return canonicalise(mapping, ids, sortKey);
}

/**
 * Split any community whose members are not connected to each other into its connected
 * components. Modularity can leave two unrelated groups in one community; this guarantees
 * that every returned group is something you could actually reason about as one unit.
 * @param {Object<string, string>} com
 * @param {Array<{id: string|number, sort: string}>} nodes
 * @param {Array<{from: string|number, to: string|number}>} edges
 * @returns {Object<string, string>} node id -> community label
 */
function splitDisconnected(com, nodes, edges) {
  var sortKey = {};
  nodes.forEach(function (n) { sortKey[String(n.id)] = n.sort; });
  var neighbours = {};
  Object.keys(com).forEach(function (id) { neighbours[id] = []; });
  edges.forEach(function (edge) {
    var a = String(edge.from);
    var b = String(edge.to);
    if (a === b || com[a] === undefined || com[a] !== com[b]) return;
    neighbours[a].push(b);
    neighbours[b].push(a);
  });

  var byCommunity = {};
  Object.keys(com).forEach(function (id) {
    (byCommunity[com[id]] = byCommunity[com[id]] || []).push(id);
  });

  var out = {};
  Object.keys(byCommunity).sort(compareStrings).forEach(function (label) {
    var members = byCommunity[label].sort(function (a, b) {
      return compareStrings(sortKey[a] || a, sortKey[b] || b);
    });
    var seen = {};
    members.forEach(function (start) {
      if (seen[start]) return;
      var stack = [start];
      var component = [];
      seen[start] = true;
      while (stack.length) {
        var id = stack.pop();
        component.push(id);
        neighbours[id].forEach(function (next) {
          if (!seen[next]) {
            seen[next] = true;
            stack.push(next);
          }
        });
      }
      component.sort(function (a, b) {
        return compareStrings(sortKey[a] || a, sortKey[b] || b);
      });
      var stable = component[0];
      component.forEach(function (id) { out[id] = stable; });
    });
  });
  return out;
}

/**
 * Fold communities smaller than minSize into the neighbour they share the most edges with.
 * A one-file "community" is a fact about modularity, not an architecture unit: once the split is
 * computed, small groups are reattached to the group they actually talk to. Groups with no links
 * at all are left alone (they are genuinely isolated) and reported separately by the caller.
 * @param {Object<string, string>} com
 * @param {Array<{id: string|number, sort: string}>} nodes
 * @param {Array<{from: string|number, to: string|number}>} edges
 * @param {number} minSize - Smallest group worth keeping
 * @returns {Object<string, string>} node id -> community label
 */
function mergeSmall(com, nodes, edges, minSize) {
  minSize = minSize || 3;
  var sortKey = {};
  nodes.forEach(function (n) { sortKey[String(n.id)] = n.sort; });

  var group = {};
  Object.keys(com).forEach(function (id) { group[id] = com[id]; });
  var fixed = {};

  for (var guard = 0; guard < 1000; guard++) {
    var members = {};
    Object.keys(group).forEach(function (id) {
      (members[group[id]] = members[group[id]] || []).push(id);
    });

    var small = Object.keys(members).filter(function (label) {
      return members[label].length < minSize && !fixed[label];
    });
    if (!small.length) break;
    small.sort(function (a, b) {
      return members[a].length - members[b].length ||
        compareStrings(sortKey[members[a][0]] || members[a][0], sortKey[members[b][0]] || members[b][0]);
    });

    var label = small[0];
    var links = {};
    edges.forEach(function (edge) {
      var a = String(edge.from);
      var b = String(edge.to);
      if (a === b) return;
      var ga = group[a];
      var gb = group[b];
      if (ga === label && gb !== label) links[gb] = (links[gb] || 0) + 1;
      else if (gb === label && ga !== label) links[ga] = (links[ga] || 0) + 1;
    });

    var targets = Object.keys(links);
    if (!targets.length) {
      fixed[label] = true;
      continue;
    }
    targets.sort(function (a, b) {
      return links[b] - links[a] ||
        members[b].length - members[a].length ||
        compareStrings(a, b);
    });
    var target = targets[0];
    members[label].forEach(function (id) { group[id] = target; });
  }

  return canonicalise(group, Object.keys(group), sortKey);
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
      return compareStrings(x, y);
    });
    var hub = members.slice().sort(function (a, b) {
      return (degree[b] || 0) - (degree[a] || 0) || compareStrings(sortKey[a] || a, sortKey[b] || b);
    })[0];
    return { members: members, hub: hub };
  }).sort(function (a, b) {
    return b.members.length - a.members.length ||
      compareStrings(sortKey[a.members[0]] || a.members[0], sortKey[b.members[0]] || b.members[0]);
  });
}

module.exports = {
  detectCommunities: detectCommunities,
  splitDisconnected: splitDisconnected,
  mergeSmall: mergeSmall,
  groupCommunities: groupCommunities,
  modularity: modularity
};
