"use strict";
// Leaf module: Next.js file-based routing (App Router + Pages Router), as pure
// functions over a repo-relative path and a parsed AST. No I/O, no model — the
// JS parser calls this to turn file-based routing into capabilities, and the
// system map reads those capabilities back. Other frameworks hook in here
// later (React Router, SvelteKit...) — the shape is the same: path -> route +
// boundary.

var HTTP_METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"];
var ROUTE_EXTS = ["js", "jsx", "ts", "tsx", "mjs"];
var DATA_FETCHERS = ["getServerSideProps", "getStaticProps", "getStaticPaths"];
// Pages Router files that are not routes: the custom App/Document, the error
// page, and the built-in error pages.
var PAGES_NON_ROUTES = ["_app", "_document", "_error", "404", "500"];

/** Segment of an App Router path -> URL pattern: [slug] -> {slug}, [...slug] -> {...slug}. */
function segmentToPattern(segment) {
  var catchAll = /^\[\[?\.\.\.([A-Za-z_][A-Za-z0-9_]*)\]?\]$/.exec(segment);
  if (catchAll) return "{..." + catchAll[1] + "}";
  var dynamic = /^\[([A-Za-z_][A-Za-z0-9_]*)\]$/.exec(segment);
  if (dynamic) return "{" + dynamic[1] + "}";
  return segment;
}

/**
 * A repo-relative file path -> its App Router route, or null when the file is
 * not a route file. `app/page.tsx` is the `/` page; `app/blog/[slug]/page.tsx`
 * is `/blog/{slug}`; `app/api/orders/route.ts` is the `/api/orders` API route.
 * Route groups `(marketing)` never appear in the URL; `app` may live under
 * `src/`. Anything that is not a `page.*` / `route.*` under an `app/` dir is null.
 */
function appRouteFromFile(relPath) {
  var parts = String(relPath || "").replace(/\\/g, "/").split("/").filter(Boolean);
  if (parts.length < 2) return null;
  var file = parts[parts.length - 1];
  var match = /^(page|route)\.([A-Za-z0-9]+)$/.exec(file);
  if (!match || ROUTE_EXTS.indexOf(match[2]) === -1) return null;
  // The app dir is the `app` segment directly above the route segments. A repo
  // can hold it at the root or under src/; deeper nesting (packages/web/app)
  // works the same way, because only the segment right above the route matters.
  var appIndex = -1;
  for (var i = 0; i < parts.length - 1; i++) {
    if (parts[i] === "app") { appIndex = i; break; }
  }
  if (appIndex === -1) return null;
  var segments = parts.slice(appIndex + 1, parts.length - 1)
    .filter(function (seg) { return !/^\(.*\)$/.test(seg); }) // route groups
    .map(segmentToPattern);
  return {
    kind: match[1] === "page" ? "page" : "route",
    routePath: segments.length ? "/" + segments.join("/") : "/",
    framework: "next"
  };
}

/**
 * The server/client boundary of a file, from its directive prologue:
 * `"use client"` -> "client", `"use server"` -> "server", anything else null.
 * Only leading string-literal statements count — a directive after real code
 * is a plain string, not a directive.
 */
function boundaryOf(ast) {
  if (!ast || !ast.body) return null;
  for (var i = 0; i < ast.body.length; i++) {
    var stmt = ast.body[i];
    if (stmt.type !== "ExpressionStatement" || !stmt.expression) return null;
    var expr = stmt.expression;
    if ((expr.type === "Literal" || expr.type === "StringLiteral") && typeof expr.value === "string") {
      if (expr.value === "use client") return "client";
      if (expr.value === "use server") return "server";
      continue;
    }
    return null;
  }
  return null;
}

/**
 * A repo-relative file path -> its Pages Router route, or null when the file
 * is not a route file. `pages/index.js` is the `/` page; `pages/blog/[slug].js`
 * is `/blog/{slug}`; `pages/api/users.js` is the `/api/users` API route.
 * The `pages` dir may live at the root or under `src/` — that is where Next
 * looks for it. A `pages/` folder nested deeper (a React SPA's
 * `client/src/pages/`, say) is not a Pages Router, so it returns null:
 * every file under `pages/` would otherwise read as a route, including
 * plain components. A trailing `/index` segment is the same route as its
 * parent (`pages/blog/[slug]/index.js` == `[slug].js`). `_app` / `_document` /
 * `_error` / `404` / `500` are app shell, not routes.
 */
function pagesRouteFromFile(relPath) {
  var parts = String(relPath || "").replace(/\\/g, "/").split("/").filter(Boolean);
  if (parts.length < 2) return null;
  var file = parts[parts.length - 1];
  var match = /^([A-Za-z0-9_$\[\].-]+)\.([A-Za-z0-9]+)$/.exec(file);
  if (!match || ROUTE_EXTS.indexOf(match[2]) === -1) return null;
  var pagesIndex = -1;
  for (var i = 0; i < parts.length - 1; i++) {
    if (parts[i] === "pages") { pagesIndex = i; break; }
  }
  if (pagesIndex === -1) return null;
  // Next.js only reads <root>/pages or <root>/src/pages. Anything deeper is
  // another app's folder that happens to be called pages/.
  if (pagesIndex > 1 || (pagesIndex === 1 && parts[0] !== "src")) return null;
  var segments = parts.slice(pagesIndex + 1, parts.length - 1);
  var base = match[1];
  if (base !== "index") segments.push(base);
  if (!segments.length) return { kind: "page", routePath: "/", framework: "next" };
  if (PAGES_NON_ROUTES.indexOf(segments[0]) !== -1 && segments.length === 1) return null;
  var routePath = "/" + segments.map(segmentToPattern).join("/");
  if (segments[0] === "api") return { kind: "route", routePath: routePath, framework: "next" };
  return { kind: "page", routePath: routePath, framework: "next" };
}

/**
 * Exported Pages Router data fetchers in a file: `getServerSideProps`,
 * `getStaticProps`, `getStaticPaths` — as `export async function X(...)` or
 * `export const X = async (...) => ...`. Returns the names found, in order.
 * A page that exports one is server-rendered (SSR/SSG); a page with none is
 * still server by default, just without server data fetching.
 */
function exportedDataFetchers(ast) {
  var found = [];
  if (!ast || !ast.body) return found;
  ast.body.forEach(function (stmt) {
    if (stmt.type !== "ExportNamedDeclaration" || !stmt.declaration) return;
    var decl = stmt.declaration;
    if (decl.type === "FunctionDeclaration" && decl.id && DATA_FETCHERS.indexOf(decl.id.name) !== -1) {
      found.push(decl.id.name);
    } else if (decl.type === "VariableDeclaration") {
      (decl.declarations || []).forEach(function (d) {
        if (!d.id || d.id.type !== "Identifier" || DATA_FETCHERS.indexOf(d.id.name) === -1) return;
        if (d.init && (d.init.type === "FunctionExpression" || d.init.type === "ArrowFunctionExpression")) {
          found.push(d.id.name);
        }
      });
    }
  });
  return found;
}

/**
 * The function node of the file's default export, or null. Covers
 * `export default function handler(...) {}`, `export default async (req, res)
 * => {...}`, and `export default handler` where `handler` is a top-level
 * function / variable holding one. The Pages Router API route handler is the
 * default export, so the flow walker resolves it through this.
 */
function defaultExportFunction(ast) {
  if (!ast || !ast.body) return null;
  var byName = {};
  ast.body.forEach(function (stmt) {
    if (stmt.type === "FunctionDeclaration" && stmt.id) byName[stmt.id.name] = stmt;
    if (stmt.type === "VariableDeclaration") {
      (stmt.declarations || []).forEach(function (d) {
        if (d.id && d.id.type === "Identifier" && d.init &&
            (d.init.type === "FunctionExpression" || d.init.type === "ArrowFunctionExpression")) {
          byName[d.id.name] = d.init;
        }
      });
    }
  });
  var found = null;
  ast.body.forEach(function (stmt) {
    if (found || stmt.type !== "ExportDefaultDeclaration" || !stmt.declaration) return;
    var decl = stmt.declaration;
    if (decl.type === "FunctionDeclaration" || decl.type === "FunctionExpression" ||
        decl.type === "ArrowFunctionExpression") {
      found = decl;
    } else if (decl.type === "Identifier") {
      found = byName[decl.name] || null;
    }
  });
  return found;
}

/**
 * HTTP methods a Pages Router API handler serves, read from `req.method`
 * checks inside its default export: `req.method === "GET"` comparisons and
 * `switch (req.method) { case "GET": ... }`. The request object is usually
 * named `req`, but any `<x>.method` counts — the name is a convention, not
 * a contract. Returns [] when the handler serves every method the same way;
 * the caller then records one `ALL` route instead of one per method.
 */
function pagesApiMethods(ast) {
  var fn = defaultExportFunction(ast);
  if (!fn || !fn.body) return [];
  var methods = [];
  function note(name) {
    if (HTTP_METHODS.indexOf(name) !== -1 && methods.indexOf(name) === -1) methods.push(name);
  }
  function isMethodMember(node) {
    return !!node && node.type === "MemberExpression" && !node.computed &&
      node.property && node.property.type === "Identifier" && node.property.name === "method";
  }
  function methodLiteral(node) {
    if (!node) return null;
    if ((node.type === "Literal" || node.type === "StringLiteral") && typeof node.value === "string") return node.value;
    return null;
  }
  function visit(node) {
    if (!node || typeof node.type !== "string") return;
    if (node.type === "BinaryExpression" && node.operator === "===") {
      // Only a comparison against a `.method` member counts: `foo === "GET"`
      // is not a method dispatch, `req.method === "GET"` is.
      if (isMethodMember(node.left)) note(methodLiteral(node.right));
      else if (isMethodMember(node.right)) note(methodLiteral(node.left));
    }
    if (node.type === "SwitchStatement" && isMethodMember(node.discriminant)) {
      (node.cases || []).forEach(function (c) { note(methodLiteral(c.test)); });
    }
    if (node !== fn && (node.type === "FunctionDeclaration" ||
        node.type === "FunctionExpression" || node.type === "ArrowFunctionExpression")) return;
    Object.keys(node).forEach(function (key) {
      if (key === "parent") return;
      var child = node[key];
      if (Array.isArray(child)) child.forEach(visit);
      else if (child && typeof child.type === "string") visit(child);
    });
  }
  visit(fn.body);
  return methods;
}

/**
 * Exported route handlers in a `route.ts` file: `export async function GET(...)`
 * or `export const GET = async (...) => ...`. Returns [{ name, line }].
 * `export { GET }` re-exports are not handlers defined here, so they are skipped.
 */
function exportedRouteHandlers(ast) {
  var handlers = [];
  if (!ast || !ast.body) return handlers;
  ast.body.forEach(function (stmt) {
    if (stmt.type !== "ExportNamedDeclaration" || !stmt.declaration) return;
    var decl = stmt.declaration;
    if (decl.type === "FunctionDeclaration" && decl.id && HTTP_METHODS.indexOf(decl.id.name) !== -1) {
      handlers.push({ name: decl.id.name, line: decl.loc && decl.loc.start ? decl.loc.start.line : null });
    } else if (decl.type === "VariableDeclaration") {
      (decl.declarations || []).forEach(function (d) {
        if (!d.id || d.id.type !== "Identifier" || HTTP_METHODS.indexOf(d.id.name) === -1) return;
        if (d.init && (d.init.type === "FunctionExpression" || d.init.type === "ArrowFunctionExpression")) {
          handlers.push({ name: d.id.name, line: d.loc && d.loc.start ? d.loc.start.line : null });
        }
      });
    }
  });
  return handlers;
}

module.exports = {
  HTTP_METHODS: HTTP_METHODS,
  DATA_FETCHERS: DATA_FETCHERS,
  appRouteFromFile: appRouteFromFile,
  pagesRouteFromFile: pagesRouteFromFile,
  segmentToPattern: segmentToPattern,
  boundaryOf: boundaryOf,
  exportedRouteHandlers: exportedRouteHandlers,
  exportedDataFetchers: exportedDataFetchers,
  defaultExportFunction: defaultExportFunction,
  pagesApiMethods: pagesApiMethods
};
