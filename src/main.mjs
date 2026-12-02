import './polyfill.mjs';
import './styles.css';

import { Database } from '../engine/engine.mjs';
import { seed, EXAMPLES } from './seed.mjs';
import { trace, snapshot, inventory } from './trace.mjs';
import { esc, tokensHtml, astHtml, planHtml, treesSvg, densitySvg, stepDetail, resultsHtml } from './render.mjs';

const DB_PATH = '/demo.db';

// ---------- state -----------------------------------------------------------

let db;
let schema = [];
let current = null; // last trace
let index = 0;
let timer = null;
let activeExample = EXAMPLES[0].id;
let densityFor = null;
let treeCache = [];

// ---------- boot ------------------------------------------------------------

function boot() {
  db = Database.create(DB_PATH);
  seed(db);
  schema = inventory(db);
  document.getElementById('sql').value = EXAMPLES[0].sql;
  renderSchema();
  run(EXAMPLES[0].sql, { animate: false });
}

function resetDatabase() {
  try {
    db.fm.close();
  } catch {
    /* already closed */
  }
  boot();
}

// ---------- execution -------------------------------------------------------

function run(sql, { animate = true } = {}) {
  stop();
  current = trace(db, sql);
  index = 0;
  schema = inventory(db);
  treeCache = collectTrees();
  renderSchema();
  renderAll();

  if (!animate || current.steps.length > 400) {
    index = current.steps.length - 1;
    renderAll();
    return;
  }
  play();
}

function play() {
  if (!current || !current.steps.length) return;
  if (index >= current.steps.length - 1) index = 0;
  const speed = Math.max(14, Math.min(140, Math.round(7000 / current.steps.length)));
  timer = setInterval(() => {
    if (index >= current.steps.length - 1) {
      stop();
      return;
    }
    index++;
    renderAll();
  }, speed);
  renderAll();
}

function stop() {
  if (timer) clearInterval(timer);
  timer = null;
  renderAll();
}

function jump(i) {
  if (!current) return;
  index = Math.max(0, Math.min(current.steps.length - 1, i));
  renderAll();
}

// ---------- render ----------------------------------------------------------

function renderAll() {
  renderStages();
  renderMetrics();
  renderTree();
  renderTimeline();
  renderResults();
}

function stageIndex(type) {
  return current ? current.steps.findIndex((s) => s.t === type) : -1;
}

function renderStages() {
  const t = current;
  const reached = (type) => {
    const at = stageIndex(type);
    return at !== -1 && index >= at;
  };

  const tokensCard = document.getElementById('card-tokens');
  const astCard = document.getElementById('card-ast');
  const planCard = document.getElementById('card-plan');

  tokensCard.classList.toggle('dim', !reached('tokenize'));
  astCard.classList.toggle('dim', !reached('parse'));
  planCard.classList.toggle('dim', !reached('plan'));

  document.getElementById('tokens-body').innerHTML = t?.stages.tokens
    ? tokensHtml(t.stages.tokens)
    : '<span class="muted">—</span>';

  document.getElementById('tokens-count').textContent = t?.stages.tokens
    ? `${t.stages.tokens.length - 1} tokens`
    : '';

  document.getElementById('ast-body').innerHTML = t?.stages.ast
    ? astHtml(t.stages.ast)
    : '<span class="muted">—</span>';

  document.getElementById('plan-body').innerHTML = t?.stages.plan
    ? planHtml(t.stages.plan) + planNote(t)
    : t?.error
      ? `<div class="empty">${esc(t.error)}</div>`
      : '<span class="muted">—</span>';
}

/** When the cost model and the executor disagree, say why in one sentence. */
function planNote(t) {
  const plan = t.stages.plan;
  if (!plan || plan.pages == null) return '';
  if (t.pagesRead <= Math.max(plan.pages * 1.5, plan.pages + 2)) return '';

  const strategy = String(plan.strategy ?? '');
  let why = 'The cost model estimates fixed page counts; the executor does per-row work the estimate ignores.';

  if (strategy.includes('join')) {
    why = 'The estimate counts one index probe per join. In reality every left row probes it, so the work scales with the number of rows.';
  } else if (strategy === 'index-seek') {
    why = 'The planner expects a key seek, but single-table reads go through the scan path — so the whole table is read instead.';
  } else if (strategy === 'secondary-index-seek') {
    why = 'The estimate counts the index probe only. Every matching row id then costs another descent into the table tree.';
  }

  return `<div class="plan-note"><b>${t.pagesRead}</b> pages read vs <b>${plan.pages}</b> estimated. ${esc(why)}</div>`;
}

function renderMetrics() {
  const t = current;
  if (!t) return;

  const planned = t.stages.plan?.pages;
  const actual = t.pagesRead;
  const mismatch = typeof planned === 'number' && actual > Math.max(planned * 1.6, planned + 2);

  setMetric('m-pages', actual, `${t.steps.filter((s) => s.t === 'read').length} page reads`);
  setMetric('m-rows', t.result?.rows.length ?? 0, t.error ? 'statement failed' : 'rows returned');
  setMetric('m-time', `${t.ms.toFixed(2)} ms`, 'wall clock');

  const planEl = document.getElementById('m-plan');
  planEl.querySelector('.v').textContent = t.stages.plan?.strategy ?? (t.error ? 'error' : '—');
  planEl.classList.toggle('warn', mismatch);
  planEl.querySelector('.s').textContent =
    planned != null
      ? mismatch
        ? `est. ${planned} · read ${actual}`
        : `estimated ${planned} pages`
      : '';
}

function setMetric(id, value, sub) {
  const el = document.getElementById(id);
  el.querySelector('.v').textContent = value;
  el.querySelector('.s').textContent = sub;
}

/** Snapshot every table and index tree once per run — writes mutate the DB. */
function collectTrees() {
  const trees = schema.map((table) => ({
    label: table.name,
    pages: snapshot(db.tables.get(table.name).bt).pages,
  }));

  for (const table of db.tables.values()) {
    for (const ix of table.indexes ?? []) {
      trees.push({ label: ix.name, pages: snapshot(ix.bt).pages });
    }
  }
  return trees;
}

function renderTree() {
  if (!current) return;

  const visited = new Set();
  let page = null;
  for (let i = 0; i <= index; i++) {
    const s = current.steps[i];
    if (s && s.t === 'read') {
      visited.add(s.page);
      page = s.page;
    }
  }

  const trees = treeCache;

  // Show the trees this statement actually touched; before the first read,
  // show everything so the section is never empty.
  const touched = trees.filter((tree) => tree.pages.some((p) => visited.has(p.page)));
  const shown = touched.length ? touched : trees;

  document.getElementById('tree-host').innerHTML = treesSvg(shown, { visited, current: page });
}

function renderTimeline() {
  const t = current;
  if (!t) return;

  if (densityFor !== t) {
    document.getElementById('density-bars').innerHTML = densitySvg(t.steps);
    densityFor = t;
  }

  const pct = t.steps.length > 1 ? (index / (t.steps.length - 1)) * 100 : 0;
  const clip = document.getElementById('tl-clip-rect');
  if (clip) clip.setAttribute('width', String(pct));

  document.getElementById('cursor').style.left = `${pct}%`;
  document.getElementById('step-detail').innerHTML = stepDetail(t.steps[index], index, t.steps.length);
  document.getElementById('pos').textContent = `${index + 1} / ${t.steps.length}`;
  document.getElementById('btn-play').textContent = timer ? 'Pause' : 'Play';
}

function renderResults() {
  const t = current;
  const host = document.getElementById('results');
  if (!t) return;

  const resultAt = stageIndex('result');
  const errorAt = stageIndex('error');

  if (errorAt !== -1 && index >= errorAt) {
    host.innerHTML = `<div class="empty err">${esc(t.error)}</div>`;
    return;
  }
  if (resultAt === -1 || index < resultAt) {
    host.innerHTML = '<div class="empty">Execution in progress — step to the end to see rows.</div>';
    return;
  }
  host.innerHTML = resultsHtml(t.result);
}

function renderSchema() {
  const host = document.getElementById('schema');
  if (!host) return;
  host.innerHTML = schema
    .map(
      (table) => `
      <div class="schema-item">
        <div class="schema-name">${esc(table.name)}</div>
        <div class="schema-meta">${table.rows} rows · ${table.pages} pages</div>
        <div class="schema-cols">${table.columns
          .map((c) => `<span class="col${c.key ? ' key' : ''}">${esc(c.name)}<em>${esc(c.type.toLowerCase())}</em></span>`)
          .join('')}</div>
        ${table.indexes.length ? `<div class="schema-idx">${table.indexes.map((i) => `<span class="idx">${esc(i.name)}</span>`).join('')}</div>` : ''}
      </div>`,
    )
    .join('');
}

// ---------- wiring ----------------------------------------------------------

function setExample(id) {
  const ex = EXAMPLES.find((e) => e.id === id);
  if (!ex) return;
  activeExample = id;
  document.querySelectorAll('.ex').forEach((b) => b.classList.toggle('active', b.dataset.id === id));
  const sql = document.getElementById('sql');
  sql.value = ex.sql;
  run(ex.sql);
}

function wire() {
  const sql = document.getElementById('sql');

  document.getElementById('btn-run').addEventListener('click', () => run(sql.value));
  document.getElementById('btn-reset').addEventListener('click', resetDatabase);
  document.getElementById('btn-play').addEventListener('click', () => (timer ? stop() : play()));
  document.getElementById('btn-prev').addEventListener('click', () => jump(index - 1));
  document.getElementById('btn-next').addEventListener('click', () => jump(index + 1));

  document.querySelectorAll('.ex').forEach((btn) => {
    btn.addEventListener('click', () => setExample(btn.dataset.id));
  });

  sql.addEventListener('keydown', (e) => {
    if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
      e.preventDefault();
      run(sql.value);
    }
    if (e.key === 'Tab') {
      e.preventDefault();
      const { selectionStart: a, selectionEnd: b } = sql;
      sql.value = `${sql.value.slice(0, a)}  ${sql.value.slice(b)}`;
      sql.selectionStart = sql.selectionEnd = a + 2;
    }
  });

  document.addEventListener('keydown', (e) => {
    if (e.target.tagName === 'TEXTAREA') return;
    if (e.key === 'ArrowLeft') jump(index - 1);
    if (e.key === 'ArrowRight') jump(index + 1);
    if (e.key === ' ') {
      e.preventDefault();
      timer ? stop() : play();
    }
  });

  // clicking the density strip scrubs
  document.getElementById('density').addEventListener('click', (e) => {
    if (!current) return;
    const r = e.currentTarget.getBoundingClientRect();
    const p = (e.clientX - r.left) / r.width;
    jump(Math.round(p * (current.steps.length - 1)));
  });
}

// ---------- html shell ------------------------------------------------------

function shell() {
  const examples = EXAMPLES.map(
    (ex) =>
      `<button class="ex${ex.id === activeExample ? ' active' : ''}" data-id="${ex.id}" title="${esc(ex.note)}">${esc(ex.label)}</button>`,
  ).join('');

  document.getElementById('app').innerHTML = `
  <header class="nav">
    <div class="nav-inner">
      <a class="brand" href="./">
        <span class="logo">SQL</span>
        <span class="brand-text">Inside the Engine</span>
      </a>
      <nav class="nav-links">
        <a href="#pipeline">Pipeline</a>
        <a href="#storage">Storage</a>
        <a href="#result">Result</a>
        <a class="ghost" href="https://github.com/Aphoe4x/sql-from-scratch" target="_blank" rel="noopener">Engine source</a>
      </nav>
    </div>
  </header>

  <main class="wrap">
    <section class="hero">
      <span class="eyebrow">open source · no server · real engine</span>
      <h1>Watch a SQL query<br />actually run.</h1>
      <p class="lede">
        Type a query and follow it through a database engine written from scratch:
        <b>tokens</b>, <b>AST</b>, <b>query plan</b>, <b>B-tree pages</b>, <b>WAL frames</b>, and the rows.
        Nothing is simulated — the same engine in the repo runs in your browser.
      </p>
      <div class="hero-actions">
        <button class="btn primary" id="btn-hero-run">Run the first query</button>
        <a class="btn" href="#storage">See the pages</a>
      </div>
    </section>

    <section class="app" aria-label="Query editor">
      <div class="app-head">
        <span class="dots"><i></i><i></i><i></i></span>
        <span class="file">demo.sql</span>
        <span class="spacer"></span>
        <button class="btn small" id="btn-reset" title="Re-create the demo database">Reset DB</button>
        <button class="btn primary small" id="btn-run">Run <kbd>⌘↵</kbd></button>
      </div>
      <textarea id="sql" spellcheck="false" aria-label="SQL"></textarea>
      <div class="app-foot">
        <div class="examples">${examples}</div>
      </div>
    </section>

    <div class="metrics">
      <div class="metric" id="m-pages"><div class="k">Pages read</div><div class="v">0</div><div class="s">—</div></div>
      <div class="metric" id="m-rows"><div class="k">Rows</div><div class="v">0</div><div class="s">—</div></div>
      <div class="metric" id="m-time"><div class="k">Time</div><div class="v">0 ms</div><div class="s">—</div></div>
      <div class="metric" id="m-plan"><div class="k">Plan</div><div class="v">—</div><div class="s">—</div></div>
    </div>

    <section class="section" id="schema-section">
      <div class="section-head">
        <span class="eyebrow">00 — schema</span>
        <h2>The database you're poking at</h2>
      </div>
      <div class="schema" id="schema"></div>
    </section>

    <section class="section" id="pipeline">
      <div class="section-head">
        <span class="eyebrow">01 — pipeline</span>
        <h2>From text to rows</h2>
        <span class="hint">three stages, each one recorded</span>
      </div>
      <div class="pipeline">
        <div class="card" id="card-tokens">
          <div class="card-head"><span class="swatch" style="background:#0972d5"></span>Lexer <span class="count" id="tokens-count"></span></div>
          <div class="card-body" id="tokens-body"></div>
        </div>
        <div class="card" id="card-ast">
          <div class="card-head"><span class="swatch" style="background:#3a9ef0"></span>Parser · AST</div>
          <div class="card-body" id="ast-body"></div>
        </div>
        <div class="card" id="card-plan">
          <div class="card-head"><span class="swatch" style="background:#b45309"></span>Planner</div>
          <div class="card-body" id="plan-body"></div>
        </div>
      </div>
    </section>

    <section class="section" id="storage">
      <div class="section-head">
        <span class="eyebrow">02 — storage</span>
        <h2>Every page it touched</h2>
        <span class="hint">tables and indexes, live</span>
      </div>
      <div class="workspace">
        <div class="card canvas-card">
          <div class="card-head"><span class="swatch" style="background:#187a42"></span>B-tree pages <span class="count">4 KB each</span></div>
          <div class="card-body"><div id="tree-host"></div></div>
        </div>
        <div class="card tl-card">
          <div class="card-head"><span class="swatch" style="background:#c4381f"></span>Execution trace</div>
          <div class="tl-body">
            <div class="density" id="density"><div class="density-bars" id="density-bars"></div><div class="cursor" id="cursor"></div></div>
            <div class="transport">
              <button id="btn-prev" aria-label="Previous step">←</button>
              <button id="btn-play">Play</button>
              <button id="btn-next" aria-label="Next step">→</button>
              <span class="pos" id="pos">0 / 0</span>
            </div>
            <div class="step-detail" id="step-detail"></div>
          </div>
        </div>
      </div>
    </section>

    <section class="section" id="result">
      <div class="section-head">
        <span class="eyebrow">03 — result</span>
        <h2>Rows</h2>
      </div>
      <div class="result-wrap" id="results"></div>
    </section>

    <footer class="foot">
      <span>Engine: <a href="https://github.com/Aphoe4x/sql-from-scratch" target="_blank" rel="noopener">sql-from-scratch</a> — lexer, parser, planner, B-tree, WAL, all hand-written.</span>
      <span>Runs entirely in your browser. No server, no keys, no tracking.</span>
    </footer>
  </main>`;

  document.getElementById('btn-hero-run').addEventListener('click', () => {
    document.getElementById('sql').scrollIntoView({ block: 'center' });
    run(document.getElementById('sql').value);
  });
}

// ---------- start -----------------------------------------------------------

shell();
wire();
boot();

// Small handle for demos and automated checks: __ite.run(sql, { animate: false })
window.__ite = {
  run,
  jump,
  get trace() {
    return current;
  },
  get index() {
    return index;
  },
  get db() {
    return db;
  },
};
