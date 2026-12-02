import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { Database } from '../engine/engine.mjs';
import { seed } from '../src/seed.mjs';
import { trace } from '../src/trace.mjs';

const file = path.join(os.tmpdir(), `ite-steps-${Date.now()}.db`);
const db = Database.create(file);
seed(db);

const sql = process.argv[2] ?? 'SELECT id, name, city FROM users WHERE id = 137';
const t = trace(db, sql);
console.log(`${sql}\nplan: ${JSON.stringify(t.stages.plan)}`);
t.steps.forEach((s, i) => console.log(String(i).padStart(3), JSON.stringify(s)));
console.log('pagesRead', t.pagesRead, 'ms', t.ms.toFixed(2));

db.fm.close();
fs.rmSync(file, { force: true });
fs.rmSync(file + '.wal', { force: true });
