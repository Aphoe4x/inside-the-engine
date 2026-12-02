// Trace recorder. The engine itself is untouched: we wrap its public seams at
// runtime and record what it does, then hand the recording to the UI.
//
//   BTree.read          -> every page the tree touches
//   Database.scanRows   -> index probe vs full scan
//   Database.lookupByColumn -> key / secondary-index probes
//   FileManager.walAppend / commit -> WAL frames and the commit

import { BTree } from '../engine/btree.mjs';
import { Database } from '../engine/engine.mjs';
import { FileManager } from '../engine/fs.mjs';
import { tokenize } from '../engine/lexer.mjs';
import { parse } from '../engine/parser.mjs';

const INTERNAL = 0;
const WAL_PAGE = 1;

let sink = null;
let silence = 0;

function emit(step) {
  if (sink && silence === 0) sink.steps.push(step);
}

// --- page reads -------------------------------------------------------------
const origRead = BTree.prototype.read;
BTree.prototype.read = function (pageNum) {
  const node = origRead.call(this, pageNum);
  if (sink && silence === 0) {
    const internal = node.type === INTERNAL;
    emit({
      t: 'read',
      page: pageNum,
      kind: internal ? 'internal' : 'leaf',
      size: internal ? node.seps.length : node.entries.length,
    });
  }
  return node;
};

// --- access path ------------------------------------------------------------
const origScanRows = Database.prototype.scanRows;
Database.prototype.scanRows = function (table, where, alias) {
  const out = origScanRows.call(this, table, where, alias);
  emit({
    t: 'access',
    table: table.name,
    method: out.usedIndex ? 'index' : 'scan',
    index: out.usedIndex,
    rows: out.rows.length,
  });
  return out;
};

const origLookup = Database.prototype.lookupByColumn;
Database.prototype.lookupByColumn = function (table, column, value) {
  const rows = origLookup.call(this, table, column, value);
  if (rows !== null) {
    emit({ t: 'probe', table: table.name, column, rows: rows.length });
  }
  return rows;
};

// The planner walks the tree for statistics. That is planning cost, not
// execution, so it must not appear as page reads in the trace.
const origPlan = Database.prototype.plan;
Database.prototype.plan = function (ast) {
  silence++;
  try {
    return origPlan.call(this, ast);
  } finally {
    silence--;
  }
};

// --- write-ahead log --------------------------------------------------------
const origWal = FileManager.prototype.walAppend;
FileManager.prototype.walAppend = function (type, payload) {
  const lsn = origWal.call(this, type, payload);
  emit({ t: 'wal', lsn, kind: type === WAL_PAGE ? 'page' : 'commit', page: payload?.pageNum });
  return lsn;
};

const origCommit = FileManager.prototype.commit;
FileManager.prototype.commit = function () {
  const dirty = [...this.dirty.keys()];
  origCommit.call(this);
  emit({ t: 'commit', pages: dirty.length, lsn: this.lastCommitLSN });
};

// ---------------------------------------------------------------------------

/**
 * Run one statement and return a full trace of how it was executed.
 * @returns {{sql, steps, stages, result, error, ms, pagesRead}}
 */
export function trace(db, sql) {
  const t = {
    sql,
    steps: [],
    stages: { tokens: null, ast: null, plan: null },
    result: null,
    error: null,
    ms: 0,
    pagesRead: 0,
  };

  const previous = sink;
  sink = t;
  const t0 = performance.now();

  try {
    const tokens = tokenize(sql);
    t.stages.tokens = tokens;
    emit({ t: 'tokenize', count: tokens.length });

    const ast = parse(sql);
    t.stages.ast = ast;
    emit({ t: 'parse', node: ast.type });

    const plan = db.plan(ast);
    t.stages.plan = plan;
    emit({
      t: 'plan',
      strategy: plan?.strategy ?? null,
      pages: plan?.pages ?? null,
      rows: plan?.rowsEstimate ?? null,
      index: plan?.index ?? null,
    });

    const out = db.execAst(ast);
    t.result = {
      columns: out?.columns ?? [],
      rows: out?.rows ?? [],
    };
    emit({ t: 'result', rows: t.result.rows.length });
  } catch (err) {
    try {
      db.rollback();
    } catch {
      /* nothing staged */
    }
    t.error = err?.message ?? String(err);
    emit({ t: 'error', message: t.error });
  } finally {
    t.ms = performance.now() - t0;
    t.pagesRead = t.steps.filter((s) => s.t === 'read').length;
    sink = previous;
  }

  return t;
}

/** Read the whole B-tree without recording, for drawing it. */
export function snapshot(bt) {
  silence++;
  const pages = [];
  const seen = new Set();
  const walk = (pageNum, depth) => {
    if (seen.has(pageNum)) return;
    seen.add(pageNum);
    const node = bt.read(pageNum);
    const internal = node.type === INTERNAL;
    const rec = { page: pageNum, depth, kind: internal ? 'internal' : 'leaf' };
    if (internal) {
      rec.seps = [...node.seps];
      rec.children = [...node.children];
    } else {
      rec.entries = node.entries.map((e) => e.key);
    }
    pages.push(rec);
    if (internal) node.children.forEach((c) => walk(c, depth + 1));
  };
  walk(bt.rootPage, 0);
  silence--;
  return { root: bt.rootPage, pages };
}

/** Table + index inventory for the sidebar. */
export function inventory(db) {
  return [...db.tables.values()].map((table) => {
    const stats = snapshot(table.bt);
    return {
      name: table.name,
      columns: table.columns.map((c) => ({ name: c.name, type: c.type, key: !!c.isKey })),
      pages: stats.pages.length,
      rows: stats.pages.filter((p) => p.kind === 'leaf').reduce((a, p) => a + p.entries.length, 0),
      indexes: (table.indexes ?? []).map((ix) => ({ name: ix.name, column: ix.column, unique: !!ix.unique })),
    };
  });
}
