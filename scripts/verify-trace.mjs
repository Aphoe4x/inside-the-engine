// Headless check: run the real engine against a real file and print the trace.
// Usage: node scripts/verify-trace.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { Database } from '../engine/engine.mjs';
import { seed, EXAMPLES } from '../src/seed.mjs';
import { trace, snapshot, inventory } from '../src/trace.mjs';

const file = path.join(os.tmpdir(), `ite-${Date.now()}.db`);
const db = Database.create(file);

const t0 = Date.now();
seed(db);
console.log(`seeded in ${Date.now() - t0} ms`);

for (const table of inventory(db)) {
  console.log(
    `${table.name}: ${table.rows} rows, ${table.pages} pages, ` +
      `indexes=[${table.indexes.map((i) => i.column).join(', ')}]`,
  );
  const tree = snapshot(db.tables.get(table.name).bt);
  console.log(
    `  tree: ${tree.pages.map((p) => `#${p.page}/${p.kind}/${p.kind === 'leaf' ? p.entries.length : p.seps.length}`).join(' ')}`,
  );
}

let failed = 0;
for (const ex of EXAMPLES) {
  const t = trace(db, ex.sql);
  const ok = !t.error;
  if (!ok) failed++;
  console.log(
    `\n${ok ? 'PASS' : 'FAIL'} ${ex.id.padEnd(9)} ${t.pagesRead} pages, ${t.result?.rows.length ?? 0} rows, ` +
      `${t.ms.toFixed(2)} ms, strategy=${t.stages.plan?.strategy ?? '-'}`,
  );
  if (!ok) console.log('  error:', t.error);
  else
    console.log(
      '  steps:',
      t.steps.map((s) => s.t).join(','),
    );
}

db.fm.close();
fs.rmSync(file, { force: true });
fs.rmSync(file + '.wal', { force: true });
console.log(`\n${failed === 0 ? 'ALL EXAMPLES OK' : failed + ' FAILED'}`);
process.exit(failed === 0 ? 0 : 1);
