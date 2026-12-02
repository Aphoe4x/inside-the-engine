# Vendored engine

This directory is a copy of the engine from
[`Aphoe4x/sql-from-scratch`](https://github.com/Aphoe4x/sql-from-scratch):

| File | Responsibility |
| --- | --- |
| `lexer.mjs` | SQL text → tokens |
| `parser.mjs` | tokens → AST |
| `planner.mjs` | AST → strategy, cost estimate, index choice |
| `engine.mjs` | execution: scans, joins, aggregation, writes, DDL |
| `btree.mjs` | 4 KB page B-tree with splits and internal nodes |
| `fs.mjs` | page file + write-ahead log |
| `util.mjs` | shared helpers |

The copy is intentional: **Inside the Engine** must build and deploy as a
standalone static site. The only change made for the browser is at the module
boundary — Vite aliases `node:fs` to `src/virtual-fs.mjs`, so the engine runs
against an in-memory file system. The engine source itself is unmodified.

Upstream is the source of truth. Bug reports and engine changes belong in
[`sql-from-scratch`](https://github.com/Aphoe4x/sql-from-scratch).
