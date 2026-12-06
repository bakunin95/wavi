"use strict";
// Renders the system map: SYSTEM.md, system.mmd (runtime map), data.mmd (ER),
// cache.md, impact.md, and system-graph.json. Everything here is a pure rendering
// of the map object from systemGraph.js — no analysis happens in this file.
var fs = require("fs");
var path = require("path");

function escLabel(text) {
  return String(text || "").replace(/"/g, "'");
}

function cacheVerb(step) {
  if (step.op === "read") return "redis.get";
  if (step.op === "invalidate") return "redis.del";
  return "redis.set";
}

function stepLine(step, indent) {
  var pad = "  ".repeat(indent);
  if (step.kind === "call") {
    return pad + "- " + step.name + " — " + step.file + ":" + step.line;
  }
  if (step.kind === "db") {
    var verb = ["create", "update", "upsert", "delete", "deleteMany", "updateMany"].indexOf(step.op) !== -1 ? "writes" : "reads";
    return pad + "- " + step.name + " — " + verb + " " + (step.tables || []).join(", ");
  }
  if (step.kind === "cache") {
    var ttl = typeof step.ttl === "number" ? ", TTL " + step.ttl + "s" : "";
    return pad + "- " + cacheVerb(step) + "(\"" + step.key + "\") — " + step.op + ttl;
  }
  if (step.kind === "external") {
    return pad + "- " + step.name + " — external (" + (step.service || "?") + ")";
  }
  if (step.kind === "response") {
    if (step.view) {
      var target = step.viewFile ? step.viewFile : "view not found";
      var locals = step.locals ? " (locals: " + step.locals.join(", ") + ")" : "";
      return pad + "- response: " + step.name + "('" + step.view + "') → " + target + locals;
    }
    return pad + "- response: " + step.name + " (dynamic view)";
  }
  return pad + "- " + step.name;
}

function renderSteps(steps, indent, out) {
  steps.forEach(function (s) {
    out.push(stepLine(s, indent));
    if (s.children && s.children.length) renderSteps(s.children, indent + 1, out);
  });
}

function renderFlow(flow) {
  var out = [];
  out.push("### " + flow.method + " " + flow.fullPath + (flow.confidence === "likely" ? " (likely)" : ""));
  out.push("");
  flow.middleware.forEach(function (mw) {
    out.push("- auth: " + mw.name + (mw.file ? " — " + mw.file + ":" + (mw.line || "?") : " (unresolved)"));
    if (mw.steps && mw.steps.length) renderSteps(mw.steps, 1, out);
  });
  if (flow.handler.found) {
    out.push("- handler: " + flow.handler.name + " — " + flow.handler.file + ":" + flow.handler.line);
  } else {
    out.push("- handler: " + (flow.handler.name || "?") + " (unresolved — flow is partial)");
  }
  renderSteps(flow.steps, 1, out);
  if (flow.invalidatedBy.length) {
    flow.invalidatedBy.forEach(function (inv) {
      out.push("- cache invalidated by: " + (inv.by || "?") + " → redis.del(\"" + inv.key + "\") — " + inv.file + ":" + inv.line);
    });
  }
  flow.renderedBy.forEach(function (r) {
    out.push("- rendered by: " + r.file + (r.component ? " → " + r.component : "") + " (fetch " + r.url + ")");
  });
  return out.join("\n");
}

function renderSystemMd(map) {
  var out = [];
  out.push("# System map");
  out.push("");
  var pages = map.pages.length;
  out.push("## What this app does");
  out.push("");
  function plural(n, one, many) { return n + " " + (n === 1 ? one : many); }
  out.push(plural(pages, "page", "pages") + ", " + plural(map.flows.length, "route", "routes") + ", " +
    plural(map.tables.length, "table", "tables") + ", " + plural(map.cache.keys.length, "cache key", "cache keys") + ", " +
    plural(map.externals.length, "external service", "external services") +
    ((map.views && map.views.length) ? ", " + plural(map.views.length, "view", "views") : "") + ".");
  out.push("");
  out.push("## Runtime");
  out.push("");
  // The chain is derived from what the map actually found — the old line
  // hardcoded "Express server → Prisma" and printed it on apps with neither
  // (4 of the 5 repos in the Dec 1 real test). Prisma appears only when a
  // schema was parsed (tables exist); the framework only when its routes
  // were detected. An external service is listed on its own line only when
  // the chain above does not already name it.
  var dbNames = { postgresql: "Postgres", mysql: "MySQL", mongodb: "MongoDB", sqlite: "SQLite", sqlserver: "SQL Server", cockroachdb: "CockroachDB" };
  var shown = {};
  var chain = [map.pages.length ? "Browser" : "Client"];
  if (map.framework === "next") { chain.push("Next.js server"); shown["Next.js server"] = true; }
  else if (map.framework === "express") { chain.push("Express server"); shown["Express server"] = true; }
  chain.push(map.flows.length ? "API routes" : "no API routes");
  if (map.tables.length) {
    chain.push("Prisma");
    var db = dbNames[map.provider] || map.provider || "?";
    chain.push(db);
    shown.Prisma = true;
    shown[db] = true;
  }
  out.push(chain.join(" → "));
  if (map.cache.keys.length) { out.push("                              ↘ Redis"); shown.Redis = true; }
  map.externals.forEach(function (ext) {
    if (!shown[ext.name]) out.push("                              ↘ " + ext.name);
  });
  out.push("");
  out.push("Full diagram: system.mmd");
  out.push("");
  out.push("## Data model");
  out.push("");
  map.tables.forEach(function (t) {
    var usage = t.orphan ? " — orphan, never read or written"
      : (t.readers.length || t.writers.length
        ? " — read by " + t.readers.length + " file(s), written by " + t.writers.length + " file(s)"
        : " — read only via join in " + t.flows.join(", "));
    var label = t.model && t.model !== t.table ? t.table + " (" + t.model + ")" : t.table;
    out.push("- " + label + ": " + t.fields.length + " fields" + usage);
  });
  out.push("");
  out.push("ER diagram: data.mmd");
  out.push("");
  out.push("## Top flows");
  out.push("");
  map.flows.forEach(function (flow) {
    out.push(renderFlow(flow));
    out.push("");
  });
  if (map.views && map.views.length) {
    out.push("## Views");
    out.push("");
    var viewNote = "Server-rendered templates (.ejs / .pug) — which route renders each one, and which locals each template actually uses:";
    if (map.middlewareLocals && map.middlewareLocals.length) {
      viewNote += " Locals set in middleware (`res.locals` / `app.locals`: " + map.middlewareLocals.join(", ") + ") count as passed to every view.";
    }
    out.push(viewNote);
    out.push("");
    map.views.forEach(function (v) {
      var rendered = v.renderedBy.map(function (r) {
        return r.route + (r.locals ? " (locals: " + r.locals.join(", ") + ")" : "");
      }).join(", ");
      if (v.looseRenders.length) {
        if (rendered) rendered += ", ";
        rendered += v.looseRenders.map(function (r) { return "also rendered from " + r.file + ":" + r.line; }).join(", ");
      }
      rendered = rendered || "never rendered";
      var line = "- " + v.file + " (" + v.engine + ") — rendered by " + rendered +
        "; uses " + (v.variables.join(", ") || "nothing");
      if (v.includes.length) {
        line += "; includes " + v.includes.map(function (i) { return i.file || i.view; }).join(", ");
      }
      if (v.extends) line += "; extends " + (v.extends.file || v.extends.view);
      if (v.missingLocals.length) line += " — MISSING LOCALS: " + v.missingLocals.join(", ");
      out.push(line);
    });
    out.push("");
  }
  out.push("## Caching");
  out.push("");
  map.cache.keys.forEach(function (k) {
    out.push("- " + k.key + ": TTL " + (k.ttl === null ? "none" : k.ttl + "s") +
      ", written by " + k.writes.length + ", read by " + k.reads.length +
      ", invalidated by " + (k.invalidatedBy.length ? k.invalidatedBy.map(function (i) { return i.fn || i.file; }).join(", ") : "nobody") +
      (k.risks.length ? " — RISKS: " + k.risks.join("; ") : ""));
  });
  out.push("");
  out.push("Full table: cache.md");
  out.push("");
  out.push("## Boundaries");
  out.push("");
  out.push("Public: " + (map.publicRoutes.join(", ") || "none"));
  out.push("");
  out.push("Auth: " + (map.protectedRoutes.join(", ") || "none"));
  out.push("");
  out.push("Admin: " + (map.adminRoutes.join(", ") || "none"));
  out.push("");
  var fwPages = map.pages.filter(function (p) { return p.route; });
  if (fwPages.length) {
    out.push("Framework routes (Next.js App Router) — server pages run on the server, client pages in the browser:");
    out.push("");
    fwPages.forEach(function (p) {
      out.push("- GET " + p.route + " — " + (p.boundary || "server") + " — " + p.file);
    });
    out.push("");
  }
  var exposed = map.env.vars.filter(function (v) { return v.clientExposed; });
  out.push("Client-exposed env: " + (exposed.map(function (v) { return v.name; }).join(", ") || "none"));
  out.push("");
  out.push("## Risks");
  out.push("");
  if (!map.risks.length) {
    out.push("None found.");
  } else {
    map.risks.forEach(function (r) {
      out.push("- [" + r.severity + "] " + r.text);
    });
  }
  out.push("");
  out.push("## Change impact");
  out.push("");
  map.impact.tables.forEach(function (t) {
    out.push("- Changing " + t.table + " affects " + t.files.length + " file(s), " +
      t.routes.length + " route(s), " + t.cacheKeys.length + " cache key(s).");
  });
  out.push("");
  out.push("Full impact: impact.md");
  out.push("");
  return out.join("\n");
}

function renderSystemMmd(map) {
  var lines = ["flowchart LR"];
  var ids = {};
  var counter = 0;
  function idFor(nodeId) {
    if (!ids[nodeId]) ids[nodeId] = "n" + (counter++);
    return ids[nodeId];
  }
  var layers = { browser: "Browser", server: "Server", data: "Data", external: "External" };
  Object.keys(layers).forEach(function (layer) {
    // Env vars are config, not runtime — they live in system-graph.json and SYSTEM.md, not the diagram.
    var layerNodes = map.nodes.filter(function (n) { return n.layer === layer && n.kind !== "column" && n.kind !== "envVar"; });
    if (!layerNodes.length) return;
    lines.push("    subgraph " + layer + "[\"" + layers[layer] + "\"]");
    layerNodes.forEach(function (n) {
      lines.push("        " + idFor(n.id) + "[\"" + escLabel(n.label) + "\"]");
    });
    lines.push("    end");
  });
  // A key read and written renders the same line twice (reads/writes share the
  // key as label); the graph keeps both, the diagram shows one.
  var seenEdge = {};
  map.edges.forEach(function (e) {
    if (e.relationship === "has" || e.relationship === "caches") return;
    if (!ids[e.from] || !ids[e.to]) return;
    var key = ids[e.from] + ">" + ids[e.to] + ">" + e.label;
    if (seenEdge[key]) return;
    seenEdge[key] = true;
    lines.push("    " + ids[e.from] + " -->|" + escLabel(e.label) + "| " + ids[e.to]);
  });
  return lines.join("\n") + "\n";
}

function renderDataMmd(map) {
  var lines = ["erDiagram"];
  map.models.forEach(function (model) {
    lines.push("    " + model.name + " {");
    model.fields.forEach(function (f) {
      var keys = [];
      if (f.isId) keys.push("PK");
      if (f.relation) keys.push("FK");
      if (f.isUnique) keys.push("UK");
      var comment = f.isOptional ? " \"nullable\"" : "";
      lines.push("        " + f.type + " " + f.name + (keys.length ? " " + keys.join(", ") : "") + comment);
    });
    lines.push("    }");
  });
  map.er.forEach(function (e) {
    lines.push("    " + e.from + " ||--o{ " + e.to + " : " + e.label);
  });
  map.tables.forEach(function (t) {
    if (t.orphan) lines.push("    %% " + t.table + " is never read or written by any code");
  });
  return lines.join("\n") + "\n";
}

function renderCacheMd(map) {
  var out = [];
  out.push("# Cache map");
  out.push("");
  out.push("| Layer | Key | TTL | Written by | Read by | Invalidated by | Risk |");
  out.push("|---|---|---|---|---|---|---|");
  map.cache.keys.forEach(function (k) {
    function who(list) {
      return list.map(function (i) { return (i.fn || "?") + " (" + i.file + ":" + i.line + ")"; }).join("<br>") || "—";
    }
    out.push("| Redis | `" + k.key + "` | " + (k.ttl === null ? "none" : k.ttl + "s") +
      " | " + who(k.writes) + " | " + who(k.reads) + " | " + who(k.invalidatedBy) +
      " | " + (k.risks.join("<br>") || "—") + " |");
  });
  out.push("");
  return out.join("\n");
}

function renderImpactMd(map) {
  var out = [];
  out.push("# Change impact");
  out.push("");
  out.push("## Tables");
  out.push("");
  map.impact.tables.forEach(function (t) {
    out.push("### " + t.table);
    out.push("");
    out.push("- Files: " + (t.files.join(", ") || "none"));
    out.push("- Routes: " + (t.routes.join(", ") || "none"));
    out.push("- Cache keys: " + (t.cacheKeys.join(", ") || "none"));
    out.push("");
  });
  out.push("## Routes");
  out.push("");
  map.impact.routes.forEach(function (r) {
    out.push("### " + r.route);
    out.push("");
    out.push("- Files: " + r.files.join(", "));
    out.push("- Tables: " + (r.tables.join(", ") || "none"));
    out.push("- Cache keys: " + (r.cacheKeys.join(", ") || "none"));
    out.push("");
  });
  return out.join("\n");
}

/** Write all map outputs into outDir. Returns the list of written paths. */
function writeMap(outDir, map) {
  try {
    fs.mkdirSync(outDir, { recursive: true });
  } catch (e) {}
  var written = [];
  function write(name, text) {
    var p = path.join(outDir, name);
    fs.writeFileSync(p, text, "utf8");
    written.push(p);
    console.log("Map written to " + p);
  }
  write("SYSTEM.md", renderSystemMd(map));
  write("system.mmd", renderSystemMmd(map));
  write("data.mmd", renderDataMmd(map));
  write("cache.md", renderCacheMd(map));
  write("impact.md", renderImpactMd(map));
  write("system-graph.json", JSON.stringify({
    schemaVersion: 1,
    nodes: map.nodes,
    edges: map.edges,
    flows: map.flows,
    pages: map.pages,
    views: map.views || [],
    middlewareLocals: map.middlewareLocals || [],
    cacheKeys: map.cache.keys,
    tables: map.tables.map(function (t) {
      return { model: t.model, table: t.table, readers: t.readers, writers: t.writers, flows: t.flows, orphan: t.orphan };
    }),
    envVars: map.env.vars,
    risks: map.risks
  }, null, 2));
  return written;
}

module.exports = {
  writeMap: writeMap,
  renderSystemMd: renderSystemMd,
  renderSystemMmd: renderSystemMmd,
  renderDataMmd: renderDataMmd,
  renderCacheMd: renderCacheMd,
  renderImpactMd: renderImpactMd
};
