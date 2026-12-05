# System map (`wavi map`)

`wavi map <path/to/app> [output-dir]` answers "how does this thing work?" instead of
"what is in the repo?". It builds a typed system graph over the file graph and renders
it as a report, a runtime diagram, an ER diagram, a cache table, and a change-impact
sheet — all static, deterministic, and line-numbered.

Default output directory is `<app>/wavi-map`. The standard analysis artifacts
(`graph.mmd`, `wavi-graph.json`, `graph-report.md`) land there too.

```
wavi map ./my-shop
# System map: 8 routes, 5 tables, 3 cache keys, 5 risks.
```

## What it produces

| File | Contents |
|---|---|
| `SYSTEM.md` | What the app does: runtime topology, data model, top flows, caching, boundaries, risks, change impact |
| `system.mmd` | Runtime map (Mermaid flowchart): pages → routes → handlers → services → tables / cache / external |
| `data.mmd` | ER diagram (Mermaid `erDiagram`) from the schema |
| `cache.md` | One row per cache key: TTL, written by, read by, invalidated by, risk |
| `impact.md` | Per table and per route: what breaks when it changes |
| `system-graph.json` | The typed graph (`schemaVersion: 1`): nodes, edges, flows, pages, cache keys, tables, env vars, risks |

## The model

Node kinds: `route`, `handler`, `service`, `table`, `column`, `cacheKey`,
`externalService`, `envVar`, `page`, `authBoundary`. Layers: browser, server,
data, external. Node ids are stable strings (`route:GET /api/orders/:id`,
`table:orders`, `cache:order:{id}`); edge ids reuse the stable-edge format from
`src/lib/stableId.js`.

A request flow is built by walking the handler's calls:

1. **Routes** come from the `route` capabilities (`app.get("/users", handler)`),
   with handler + middleware recorded, and `mount` capabilities
   (`app.use("/api", router)`) joined to the router's routes to get the full path.
   Next.js App Router files contribute the same kind: an exported `GET`/`POST`/...
   in `app/.../route.ts` is a route whose handler is that export, and
   `app/.../page.tsx` is a `framework-route` capability (`GET /blog/{slug}`),
   so pages show up with their URL and boundary instead of only as components.
   Pages Router files do the same: `pages/api/users.js` is a route whose
   handler is the default export — one route per method it dispatches on
   (`req.method === "GET"`), or a single `ALL` route when it serves every
   method the same way — and `pages/blog/[slug].js` is a `framework-route`
   capability carrying its data fetchers (`getServerSideProps` /
   `getStaticProps` / `getStaticPaths`) in the detail.
2. **Handlers** resolve to a real function — a controller method, a bare function
   in the route file, or an inline handler. Service calls (`orderService.find...`)
   recurse up to 3 levels deep.
3. **Prisma / Redis / external / network calls** inside the walked functions
   become steps from the capabilities already on the file — the walker does not
   re-derive them. A Prisma `include: { items: true }` pulls the joined table
   into the flow's tables.
4. **Rendered by** links a page to a route when its `fetch` URL (method + path
   pattern) matches the route's full path.
5. **Invalidated by** links a cache key to every function that deletes it.

## Confidence

A flow is `static` when every handler, middleware and service call resolved to a
real function. Anything unresolved (a handler the walker could not find, a service
call whose target is missing) marks the whole flow `likely`, and the flow is still
listed with what resolved. Heuristic steps are labelled, never silently invented.

## Risks it flags

- **Cache staleness**: a flow mutates a table (`update`/`upsert`/`delete`) without
  deleting a key that caches that table. `create` does not count — a new row
  cannot stale a per-id key.
- **No TTL** on a written key; a key that is **never invalidated**.
- **Orphan tables**: never read or written (a table read only through a Prisma
  `include` join is not an orphan).
- **Unprotected admin routes**: a route under `/admin` with no auth middleware.
- **Unused auth middleware**: defined but never attached to a route.
- **Env vars**: read but not declared in `.env.example` (schema `env("X")` counts
  as referenced); declared but never read.

## Server/client boundary (Next.js)

A file whose directive prologue says `"use client"` or `"use server"` gets a
`boundary` capability (`framework=next`). App Router pages are server
components by default, so a `page.tsx` with no directive is `boundary=server`;
one with `"use client"` is `boundary=client`. Pages Router pages are server
by default too, and their data fetchers are recorded (`data=getServerSideProps`
or `data=getStaticProps,getStaticPaths`). In the system graph the page node
carries `route` + `boundary` (+ `data` when it fetches server-side), and it
lands in the `browser` layer when client, `server` when server — the boundary
is drawn, not just listed. SYSTEM.md names each framework route with its
boundary under Boundaries.

Route mapping rules (`src/lib/systemMap/frameworkRoutes.js`): the `app/` dir
may sit at the root or under `src/`; route groups `(marketing)` never appear in
the URL; `[slug]` becomes `{slug}`, `[...slug]` and `[[...slug]]` become
`{...slug}`. Only `page.*` / `route.*` files under an `app/` dir count.
Pages Router: the `pages/` dir may sit at the root or under `src/` — that is
where Next looks for it, and a `pages/` folder nested deeper (a React SPA's
`client/src/pages/`) is not a Pages Router; a trailing
`/index` is the same route as its parent; `pages/api/*` is an API route, and
`_app` / `_document` / `_error` / `404` / `500` are app shell, not routes.
The framework for the Runtime line is Next.js whenever any of this evidence
exists — a framework-route or boundary capability, or a route file under
`app/` or `pages/` (so a `route.ts`-only app still reads as Next.js, not
Express).

## What it knows today (vertical slice)

- **Stack**: Express + Prisma + Redis (+ React pages), plus Next.js App Router
  and Pages Router routes and the server/client boundary. Routes, mounts, Prisma
  model ops, Redis get/set/setex/del, Stripe-style SDK calls, `process.env` and
  `.env.example`.
- **Schema**: `schema.prisma` (models, `@@map` tables, relations, indexes,
  enums, datasource provider).

## Limits (honest ones)

- **One stack at a time.** Fastify / Hono routes,
  React Router / SvelteKit / Astro / Nuxt file routing, server actions
  (`"use server"` inside a function, not a file), Drizzle / TypeORM /
  Mongoose schemas, and other cache layers (Next revalidate, React Query, SWR)
  are not detected yet — the extractors are per-domain modules under
  `src/lib/systemMap/` precisely so each can be added without touching the core.
- **Static only.** A flow shows what the code *can* do, not what it did at
  runtime: no query plans, no measured cache behaviour, no proof that auth
  *works* (only that middleware is attached).
- **Call attribution is by line range.** A capability inside a nested named
  function declared inside a handler is attributed to the handler. Inline
  callbacks (`.then(...)`) are walked; named helpers are not descended into.
- **Env vars in schemas** are only read from `*.prisma` files; other config
  (`.env` itself is never read — only `.env.example`).
