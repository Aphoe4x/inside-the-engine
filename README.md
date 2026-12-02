# Inside the Engine

**Watch a SQL query actually run — token by token, page by page.**

[![Live demo](https://img.shields.io/badge/live-demo-0972d5?style=flat-square)](https://aphoe4x.github.io/inside-the-engine/)
[![No server](https://img.shields.io/badge/runs-100%25%20in%20your%20browser-187a42?style=flat-square)](#how-it-works)
[![CI](https://github.com/Aphoe4x/inside-the-engine/actions/workflows/ci.yml/badge.svg)](https://github.com/Aphoe4x/inside-the-engine/actions/workflows/ci.yml)

![Inside the Engine showing a primary-key seek, its plan, and the pages read](docs/screenshot.png)

Type a query and follow it through a database engine written from scratch:
the lexer, the AST, the query planner, the B-tree pages it reads, the WAL
frames a write produces, and finally the rows. Nothing is faked or replayed —
the same engine source that powers the CLI runs in the browser.

## What you can do

- **Run any supported query** — `SELECT`, `WHERE`, `GROUP BY`, `ORDER BY`,
  `LIMIT`, `LIKE`, inner `JOIN`, `INSERT`, `UPDATE`, `DELETE`, `CREATE TABLE`,
  `CREATE INDEX`.
- **Step through execution** with play/pause, arrow keys, or by scrubbing the
  trace strip. Every page read is a step.
- **See the plan** the optimizer picked and the pages it estimated, next to
  the pages actually read.
- **Inspect the B-trees** — internal and leaf pages, live page counts, and the
  path the current query took through them.
- **Edit the demo database** — the schema, row counts and trees update after
  every statement.

Six example queries are built in: primary-key seek, secondary index, full
scan with aggregation, indexed join, `LIKE`, and a write.

## How it works

The engine was written for Node and uses `node:fs`. The browser build swaps
that single import for an in-memory file system, so the real `Database`,
`BTree`, `FileManager` and `WAL` classes run client-side:

```
SQL text
   │
   ▼
lexer.mjs      → tokens
parser.mjs     → AST
planner.mjs    → strategy + cost estimate
engine.mjs     → executes rows / writes
btree.mjs      → 4 KB pages, splits, descents
fs.mjs         → pages + write-ahead log
```

Tracing is non-invasive: the visualizer wraps `BTree.read`, `Database.scanRows`,
`Database.lookupByColumn`, and the WAL append/commit path at runtime. The engine
itself has no logging hooks and no knowledge that it is being observed.

Because it is static files with no backend, it deploys anywhere — GitHub Pages,
Netlify, a USB stick.

## Two things the visualization makes obvious

Building this surfaced two places where the cost model and the executor
disagree. Rather than hide them, the UI reports them:

1. **A primary-key seek plans an index seek, then scans.** `WHERE id = 137`
   is planned as `index-seek` with an estimate of 2 pages. Single-table reads
   still go through the scan path, so the executor reads the whole table
   (5 pages for 240 rows). The plan card shows an amber note explaining the gap.
2. **Join estimates count one probe, not one per row.** The nested-loop join
   estimates a fixed number of pages, but every left-side row performs its own
   index descent. A 35-row result reads 1,085 pages against an estimate of 7.

These are real properties of the engine, documented here instead of smoothed
over.

## Run it locally

```bash
npm install
npm run dev       # http://localhost:5173
npm run build     # static output in dist/
npm run preview   # serve the production build
```

Requirements: Node 18+.

Headless checks (no browser needed):

```bash
node scripts/verify-trace.mjs
node scripts/inspect-steps.mjs "SELECT id, name FROM users WHERE city = 'Lagos'"
```

## Project layout

```
engine/          vendored engine (lexer, parser, planner, engine, B-tree, WAL)
src/virtual-fs.mjs   in-memory node:fs replacement
src/trace.mjs        runtime instrumentation + trace recorder
src/seed.mjs         demo database and example queries
src/render.mjs       tokens, AST, plan, B-tree SVG, timeline, results
src/main.mjs         app shell, state, playback
src/styles.css       design system
scripts/             headless trace verification
```

## Engine provenance

The engine in `engine/` is vendored from
[`Aphoe4x/sql-from-scratch`](https://github.com/Aphoe4x/sql-from-scratch), a
from-scratch SQL database written in plain JavaScript. It is copied here so
this project builds and deploys standalone; the original repo remains the
source of truth for the engine. See [`engine/README.md`](engine/README.md).

## Stack

Vanilla ES modules, Vite, hand-written SVG. No UI framework, no runtime
dependencies beyond the `buffer` polyfill. Roughly 100 kB of JavaScript
gzipped to ~32 kB.
