"use strict";
// tsconfig `paths` aliases: `@/components/header` used to lose its edge entirely — the
// import resolver only understood relative paths, so a Next.js / Vite project that imports
// through `@/*` mapped almost no edges (the readme-generator retest: 54 files, 5 edges).
var assert = require("assert");
var cp = require("child_process");
var fs = require("fs");
var os = require("os");
var path = require("path");

var BIN = path.resolve(__dirname, "..", "bin", "wavi");

function makeSite(files) {
  var root = fs.mkdtempSync(path.join(os.tmpdir(), "wavi-tsconfig-"));
  Object.keys(files).forEach(function (rel) {
    fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    fs.writeFileSync(path.join(root, rel), files[rel]);
  });
  return root;
}

function analyse(root) {
  var out = path.join(root, "out", "architecture.mmd");
  var result = cp.spawnSync(process.execPath, [BIN, path.join(root, "site"), out, "--no-cache", "--no-svg", "--json-index"], { encoding: "utf8" });
  assert.strictEqual(result.status, 0, result.stderr);
  var graph = JSON.parse(fs.readFileSync(path.join(root, "out", "wavi-graph.json"), "utf8"));
  var byId = {};
  graph.nodes.forEach(function (n) { byId[n.id] = n.path; });
  return graph.edges.map(function (e) { return byId[e.from] + " -> " + byId[e.to] + " (" + e.relationship + ")"; });
}

describe("tsconfig paths aliases", function () {
  this.timeout(60000);

  it("resolves @/* to ./src/* (the Next.js pattern)", function () {
    var root = makeSite({
      "site/tsconfig.json": JSON.stringify({ compilerOptions: { paths: { "@/*": ["./src/*"] } } }),
      "site/src/app.ts": "import { Header } from '@/components/header';\nimport { format } from '@/lib/util';\n",
      "site/src/components/header.ts": "export function Header() {}\n",
      "site/src/lib/util.ts": "export function format(s) { return s; }\n"
    });
    var edges = analyse(root);
    assert.ok(edges.indexOf("src/app.ts -> src/components/header.ts (jsImport)") !== -1, edges.join("\n"));
    assert.ok(edges.indexOf("src/app.ts -> src/lib/util.ts (jsImport)") !== -1, edges.join("\n"));
  });

  it("resolves an exact (non-wildcard) mapping and a multi-target list in order", function () {
    var root = makeSite({
      "site/tsconfig.json": JSON.stringify({ compilerOptions: { paths: {
        "@config": ["./src/config.ts"],
        "@shared/*": ["./missing/*", "./src/shared/*"]
      } } }),
      "site/src/app.ts": "import { cfg } from '@config';\nimport { help } from '@shared/help';\n",
      "site/src/config.ts": "export const cfg = {};\n",
      "site/src/shared/help.ts": "export function help() {}\n"
    });
    var edges = analyse(root);
    assert.ok(edges.indexOf("src/app.ts -> src/config.ts (jsImport)") !== -1, edges.join("\n"));
    assert.ok(edges.indexOf("src/app.ts -> src/shared/help.ts (jsImport)") !== -1, edges.join("\n"));
  });

  it("resolves a bare specifier against baseUrl when no paths pattern matches", function () {
    var root = makeSite({
      "site/tsconfig.json": JSON.stringify({ compilerOptions: { baseUrl: "src" } }),
      "site/src/app.ts": "import { Header } from 'components/header';\n",
      "site/src/components/header.ts": "export function Header() {}\n"
    });
    var edges = analyse(root);
    assert.ok(edges.indexOf("src/app.ts -> src/components/header.ts (jsImport)") !== -1, edges.join("\n"));
  });

  it("resolves an aliased directory to its index file", function () {
    var root = makeSite({
      "site/tsconfig.json": JSON.stringify({ compilerOptions: { paths: { "@/*": ["./src/*"] } } }),
      "site/src/app.ts": "import { Header } from '@/components';\n",
      "site/src/components/index.ts": "export function Header() {}\n"
    });
    var edges = analyse(root);
    assert.ok(edges.indexOf("src/app.ts -> src/components/index.ts (jsImport)") !== -1, edges.join("\n"));
  });

  it("inherits paths through extends; a child paths block replaces the base's (TypeScript semantics)", function () {
    var root = makeSite({
      "site/tsconfig.base.json": JSON.stringify({ compilerOptions: { paths: { "@/*": ["./src/*"], "@lib/*": ["./lib/*"] } } }),
      // JSONC: comments and trailing commas must not break the load.
      "site/tsconfig.json": "{\n  // project config\n  \"extends\": \"./tsconfig.base.json\",\n  \"compilerOptions\": {\n    \"strict\": true,\n  },\n}\n",
      "site/src/app.ts": "import { Header } from '@/pages/home';\nimport { db } from '@lib/db';\n",
      "site/src/pages/home.ts": "export function Header() {}\n",
      "site/lib/db.ts": "export const db = {};\n"
    });
    var edges = analyse(root);
    assert.ok(edges.indexOf("src/app.ts -> src/pages/home.ts (jsImport)") !== -1, edges.join("\n"));
    assert.ok(edges.indexOf("src/app.ts -> lib/db.ts (jsImport)") !== -1, edges.join("\n"));

    // When the child declares its own paths, the base's paths are gone — that is what
    // TypeScript does, so WAVI must not invent the @lib edge here.
    var overriding = makeSite({
      "site/tsconfig.base.json": JSON.stringify({ compilerOptions: { paths: { "@lib/*": ["./lib/*"] } } }),
      "site/tsconfig.json": JSON.stringify({ extends: "./tsconfig.base.json", compilerOptions: { paths: { "@/*": ["./app/*"] } } }),
      "site/src/app.ts": "import { Header } from '@/pages/home';\nimport { db } from '@lib/db';\n",
      "site/app/pages/home.ts": "export function Header() {}\n",
      "site/lib/db.ts": "export const db = {};\n"
    });
    var edges2 = analyse(overriding);
    assert.ok(edges2.indexOf("src/app.ts -> app/pages/home.ts (jsImport)") !== -1, edges2.join("\n"));
    assert.ok(edges2.indexOf("src/app.ts -> lib/db.ts (jsImport)") === -1, edges2.join("\n"));
  });

  it("falls back to jsconfig.json and ignores an invalid tsconfig instead of crashing", function () {
    var root = makeSite({
      "site/jsconfig.json": JSON.stringify({ compilerOptions: { paths: { "@/*": ["./src/*"] } } }),
      "site/src/app.ts": "import { Header } from '@/components/header';\nimport { rel } from './rel';\n",
      "site/src/components/header.ts": "export function Header() {}\n",
      "site/src/rel.ts": "export const rel = 1;\n"
    });
    var edges = analyse(root);
    assert.ok(edges.indexOf("src/app.ts -> src/components/header.ts (jsImport)") !== -1, edges.join("\n"));
    assert.ok(edges.indexOf("src/app.ts -> src/rel.ts (jsImport)") !== -1, edges.join("\n"));

    var broken = makeSite({
      "site/tsconfig.json": "{ not json",
      "site/src/app.ts": "import { rel } from './rel';\n",
      "site/src/rel.ts": "export const rel = 1;\n"
    });
    var brokenEdges = analyse(broken);
    assert.ok(brokenEdges.indexOf("src/app.ts -> src/rel.ts (jsImport)") !== -1, brokenEdges.join("\n"));
  });

  it("leaves an unknown alias and a package import unresolved instead of inventing an edge", function () {
    var root = makeSite({
      "site/tsconfig.json": JSON.stringify({ compilerOptions: { paths: { "@/*": ["./src/*"] } } }),
      "site/src/app.ts": "import { x } from '@/does/not/exist';\nimport React from 'react';\nimport { rel } from './rel';\n",
      "site/src/rel.ts": "export const rel = 1;\n"
    });
    var edges = analyse(root);
    assert.strictEqual(edges.filter(function (e) { return e.indexOf("src/app.ts ->") === 0; }).length, 1, edges.join("\n"));
    assert.ok(edges.indexOf("src/app.ts -> src/rel.ts (jsImport)") !== -1, edges.join("\n"));
  });

  it("prefers the longest matching prefix when two patterns overlap", function () {
    var root = makeSite({
      "site/tsconfig.json": JSON.stringify({ compilerOptions: { paths: {
        "@/*": ["./src/*"],
        "@/components/*": ["./ui/*"]
      } } }),
      "site/src/app.ts": "import { Header } from '@/components/header';\nimport { util } from '@/lib/util';\n",
      "site/ui/header.ts": "export function Header() {}\n",
      "site/src/lib/util.ts": "export function util() {}\n"
    });
    var edges = analyse(root);
    assert.ok(edges.indexOf("src/app.ts -> ui/header.ts (jsImport)") !== -1, edges.join("\n"));
    assert.ok(edges.indexOf("src/app.ts -> src/lib/util.ts (jsImport)") !== -1, edges.join("\n"));
  });
});
