"use strict";
// Leaf module: Next.js App Router file conventions, as pure functions over a
// repo-relative path and a parsed AST. No I/O, no model — the JS parser calls
// this to turn file-based routing into capabilities, and the system map reads
// those capabilities back. Other frameworks hook in here later (Pages Router,
// React Router, SvelteKit...) — the shape is the same: path -> route + boundary.

var HTTP_METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"];
var ROUTE_EXTS = ["js", "jsx", "ts", "tsx", "mjs"];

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
  appRouteFromFile: appRouteFromFile,
  segmentToPattern: segmentToPattern,
  boundaryOf: boundaryOf,
  exportedRouteHandlers: exportedRouteHandlers
};
