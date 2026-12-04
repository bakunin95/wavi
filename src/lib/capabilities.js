"use strict";
// Leaf module: no outgoing imports; normalises and formats the facts a file *does*, not just what it contains.
// A capability is a small, deterministic record: { kind, name?, detail?, line? }.
// Parsers add them through db.addCapability(); the graph, text and Markdown outputs read them back.

var MAX_NAME = 60;
var MAX_DETAIL = 120;

/** Collapse whitespace and cut a value to a readable length. */
function clean(value, max) {
  if (value === null || value === undefined) return "";
  return String(value).replace(/\s+/g, " ").trim().slice(0, max);
}

/** Normalise an arbitrary capability into the stored shape. Returns null when it has no kind. */
function normalize(capability) {
  if (!capability || !capability.kind) return null;
  var out = { kind: clean(capability.kind, 24) };
  var name = clean(capability.name, MAX_NAME);
  var detail = clean(capability.detail, MAX_DETAIL);
  if (name) out.name = name;
  if (detail) out.detail = detail;
  if (typeof capability.line === "number" && capability.line > 0) out.line = capability.line;
  return out;
}

/** Stable identity used to de-duplicate capabilities (a repeated fetch is one fact, two lines are two). */
function key(capability) {
  return [capability.kind, capability.name || "", capability.detail || "", capability.line || ""].join("\u0000");
}

function compare(a, b) {
  return compareStrings(a.kind, b.kind) ||
    compareStrings(a.name || "", b.name || "") ||
    compareStrings(a.detail || "", b.detail || "") ||
    (a.line || 0) - (b.line || 0);
}

function compareStrings(a, b) {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Add one capability to a list, de-duplicated and sorted. */
function add(list, capability) {
  var cap = normalize(capability);
  if (!cap) return list;
  var id = key(cap);
  var exists = list.some(function (item) { return key(item) === id; });
  if (!exists) {
    list.push(cap);
    list.sort(compare);
  }
  return list;
}

/** Human-readable one-line form: "event click — button#save @ 12". */
function format(capability, options) {
  var text = capability.kind;
  if (capability.name) text += " " + capability.name;
  if (capability.detail) text += " — " + capability.detail;
  if (options && options.line && capability.line) text += " @" + capability.line;
  return text;
}

// Kinds that answer "what does it do?" and are worth drawing inside a file box.
// Structural bookkeeping (htmlTag, selector, export, module) stays in the JSON/Markdown outputs.
var DIAGRAM_KINDS = {
  dialog: true,
  network: true,
  event: true,
  storage: true,
  timer: true,
  navigation: true,
  route: true,
  "framework-route": true,
  boundary: true,
  component: true,
  hook: true,
  cache: true,
  db: true,
  external: true,
  form: true,
  token: true,
  media: true,
  inlineScript: true
};

/** Capability lines for the Mermaid/text view: behavioural facts only, de-duplicated, capped. */
function forDiagram(capabilities, limit) {
  var seen = {};
  var lines = [];
  (capabilities || []).forEach(function (capability) {
    if (!DIAGRAM_KINDS[capability.kind] || seen[key(capability)]) return;
    seen[key(capability)] = true;
    lines.push(format(capability));
  });
  return lines.slice(0, limit || 8);
}

/** Group capabilities by kind for the Markdown report. */
function byKind(capabilities) {
  var groups = {};
  (capabilities || []).forEach(function (capability) {
    if (!groups[capability.kind]) groups[capability.kind] = [];
    groups[capability.kind].push(capability);
  });
  return groups;
}

/**
 * Short English sentence for a file card, e.g.
 * "Alerts on load; listens for click; fetches GET /api/users; exports save."
 * Returns "" when there is nothing behavioural to say.
 */
function summarize(capabilities) {
  var caps = capabilities || [];
  var parts = [];
  var verbs = {
    dialog: "shows a dialog",
    network: "calls the network",
    event: "listens for events",
    storage: "uses browser storage",
    timer: "schedules timers",
    navigation: "navigates the page",
    route: "declares routes",
    "framework-route": "serves a framework route",
    boundary: "declares a server/client boundary",
    component: "defines components",
    hook: "uses hooks",
    cache: "caches in Redis",
    db: "queries the database",
    external: "calls external services",
    mount: "mounts routers",
    env: "reads the environment",
    object: "defines objects"
  };
  var order = ["dialog", "network", "event", "storage", "timer", "navigation", "route", "framework-route", "boundary", "component", "hook", "cache", "db", "external", "mount", "env", "object"];
  var groups = byKind(caps);
  order.forEach(function (kind) {
    if (!groups[kind]) return;
    parts.push(verbs[kind] + " (" + groups[kind].length + ")");
  });
  if (!parts.length) return "";
  var text = parts.join("; ");
  return text.charAt(0).toUpperCase() + text.slice(1) + ".";
}

module.exports = {
  normalize: normalize,
  key: key,
  compare: compare,
  add: add,
  format: format,
  forDiagram: forDiagram,
  byKind: byKind,
  summarize: summarize,
  DIAGRAM_KINDS: DIAGRAM_KINDS
};
