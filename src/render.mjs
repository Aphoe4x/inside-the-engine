// Pure render helpers: everything returns an HTML/SVG string.

const KEYWORDS = new Set([
  'SELECT', 'FROM', 'WHERE', 'AND', 'OR', 'JOIN', 'INNER', 'LEFT', 'RIGHT', 'OUTER', 'ON',
  'GROUP', 'BY', 'ORDER', 'HAVING', 'LIMIT', 'OFFSET', 'INSERT', 'INTO', 'VALUES', 'UPDATE',
  'SET', 'DELETE', 'CREATE', 'TABLE', 'INDEX', 'UNIQUE', 'PRIMARY', 'KEY', 'INTEGER', 'TEXT',
  'AS', 'ASC', 'DESC', 'LIKE', 'NOT', 'IN', 'BETWEEN', 'UNION', 'ALL', 'DISTINCT', 'IF',
  'EXISTS', 'DROP', 'ALTER', 'ADD', 'COLUMN', 'RENAME', 'TO', 'TRUNCATE', 'VACUUM', 'NULL',
]);

export function esc(v) {
  return String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

// ---------- tokens ----------------------------------------------------------

export function tokensHtml(tokens) {
  if (!tokens) return '';
  return tokens
    .map((t) => {
      if (t.kind === 'eof') return '<span class="tok tok-eof">EOF</span>';
      const isKw = t.kind === 'word' && KEYWORDS.has(t.value.toUpperCase());
      const cls = isKw ? 'tok-kw' : `tok-${t.kind}`;
      return `<span class="tok ${cls}">${esc(t.value)}</span>`;
    })
    .join('');
}

// ---------- AST -------------------------------------------------------------

export function astHtml(node, depth = 0) {
  if (node === null || node === undefined) return '<span class="ast-val">null</span>';
  if (Array.isArray(node)) {
    if (node.length === 0) return '<span class="ast-val">[]</span>';
    const allScalar = node.every((n) => n === null || typeof n !== 'object');
    if (allScalar) return `<span class="ast-val">[${node.map((n) => esc(n)).join(', ')}]</span>`;
    return node.map((n) => `<div class="ast-branch">${astHtml(n, depth + 1)}</div>`).join('');
  }
  if (typeof node !== 'object') return `<span class="ast-val">${esc(node)}</span>`;

  const label = node.type ?? 'node';
  const body = Object.keys(node)
    .filter((k) => k !== 'type' && node[k] !== undefined)
    .map((k) => {
      const v = node[k];
      if (v && typeof v === 'object') {
        return `<div class="ast-line"><span class="ast-key">${esc(k)}</span></div><div class="ast-branch">${astHtml(v, depth + 1)}</div>`;
      }
      return `<div class="ast-line"><span class="ast-key">${esc(k)}</span> <span class="ast-val">${esc(v)}</span></div>`;
    })
    .join('');

  return `<div class="ast-line"><span class="ast-type">${esc(label)}</span></div><div class="ast-branch">${body}</div>`;
}

// ---------- plan ------------------------------------------------------------

const WHY = {
  'index-seek': 'Equality on the primary key: one descent from the root to the leaf that owns the key.',
  'secondary-index-seek': 'Equality on an indexed column: probe the index for matching row ids, then fetch each row from the table tree.',
  'full-scan': 'No usable equality predicate, so every leaf page is read and each row is tested.',
  'nested-loop-join': 'For each row on the left, the whole right table is scanned.',
  'index-nested-loop-join': "For each row on the left, the right table's index is probed instead of scanned.",
  union: 'Each branch runs, then duplicates are removed.',
  'union-all': 'Each branch runs; duplicates are kept.',
};

export function planHtml(plan) {
  if (!plan) return '<div class="empty">No plan for this statement.</div>';
  const rows = Object.entries(plan)
    .filter(([, v]) => v !== undefined && typeof v !== 'object')
    .map(([k, v]) => `<div class="plan-row"><span class="k">${esc(k)}</span><span class="v">${esc(v)}</span></div>`)
    .join('');

  const nested = Object.entries(plan)
    .filter(([, v]) => v && typeof v === 'object')
    .map(([k, v]) => `<div class="plan-row"><span class="k">${esc(k)}</span><span class="v">${esc(JSON.stringify(v))}</span></div>`)
    .join('');

  return `
    <div class="plan-strategy">${esc(plan.strategy ?? 'unknown')}</div>
    ${rows}${nested}
    <div class="plan-why">${esc(WHY[plan.strategy] ?? 'The planner chose this access path from table statistics.')}</div>
  `;
}

// ---------- B-tree ----------------------------------------------------------

const NODE_W = 118;
const NODE_H = 52;
const GAP_X = 18;
const GAP_Y = 74;

export function treesSvg(trees, { visited = new Set(), current = null } = {}) {
  if (!trees.length) return '';

  let offsetX = 0;
  let maxHeight = 0;
  const groups = [];

  for (const tree of trees) {
    const byPage = new Map(tree.pages.map((p) => [p.page, p]));
    const leaves = tree.pages.filter((p) => p.kind === 'leaf');
    const xOf = new Map();

    leaves.forEach((leaf, i) => xOf.set(leaf.page, offsetX + i * (NODE_W + GAP_X)));

    // internal nodes: center over their children (deepest first)
    const internals = tree.pages.filter((p) => p.kind === 'internal').sort((a, b) => b.depth - a.depth);
    for (const node of internals) {
      const kids = node.children.map((c) => xOf.get(c)).filter((x) => x !== undefined);
      if (kids.length) xOf.set(node.page, (Math.min(...kids) + Math.max(...kids)) / 2);
    }

    const width = leaves.length * (NODE_W + GAP_X) - GAP_X;
    const depth = Math.max(...tree.pages.map((p) => p.depth), 0);
    const height = (depth + 1) * (NODE_H + GAP_Y) - GAP_Y;
    maxHeight = Math.max(maxHeight, height);

    groups.push({ tree, xOf, byPage, width, offsetX });
    offsetX += width + 56;
  }

  const parts = [];
  for (const { tree, xOf, byPage, offsetX: ox } of groups) {
    parts.push(
      `<text class="tree-label" x="${ox}" y="-14">${esc(tree.label)} · ${tree.pages.length} pages</text>`,
    );

    for (const node of tree.pages) {
      if (node.kind !== 'internal') continue;
      const px = xOf.get(node.page);
      for (const child of node.children) {
        const cx = xOf.get(child);
        if (cx === undefined) continue;
        const childDepth = byPage.get(child)?.depth ?? node.depth + 1;
        const y1 = node.depth * (NODE_H + GAP_Y) + NODE_H;
        const y2 = childDepth * (NODE_H + GAP_Y);
        const hot = visited.has(node.page) && visited.has(child);
        parts.push(
          `<line x1="${px + NODE_W / 2}" y1="${y1}" x2="${cx + NODE_W / 2}" y2="${y2}" stroke="${hot ? '#0972d5' : '#e8e8e8'}" stroke-width="${hot ? 1.8 : 1.2}" />`,
        );
      }
    }

    for (const node of tree.pages) {
      const x = xOf.get(node.page);
      const y = node.depth * (NODE_H + GAP_Y);
      const isCurrent = node.page === current;
      const seen = visited.has(node.page);
      const accent = node.kind === 'leaf' ? '#187a42' : '#0972d5';

      let fill = '#ffffff';
      let stroke = '#e8e8e8';
      if (seen) {
        fill = node.kind === 'leaf' ? '#edf8f1' : '#eef8ff';
        stroke = accent;
      }
      if (isCurrent) {
        fill = node.kind === 'leaf' ? '#d3eedd' : '#d8eefe';
        stroke = '#161616';
      }

      const title = `${node.kind} #${node.page}`;
      const detail =
        node.kind === 'leaf'
          ? `${node.entries.length} keys${node.entries.length ? ` · ${node.entries[0]}–${node.entries[node.entries.length - 1]}` : ''}`
          : `${node.seps.length} seps · ${node.children.length} kids`;

      parts.push(`
        <g class="tree-node">
          <rect x="${x}" y="${y}" width="${NODE_W}" height="${NODE_H}" rx="9"
                fill="${fill}" stroke="${stroke}" stroke-width="${isCurrent ? 2 : 1.2}"
                ${isCurrent ? 'filter="url(#glow)"' : ''} />
          <text class="tree-text" x="${x + 10}" y="${y + 21}">${esc(title)}</text>
          <text class="tree-text dim" x="${x + 10}" y="${y + 38}">${esc(detail)}</text>
        </g>`);
    }
  }

  const totalWidth = offsetX - 56;
  const totalHeight = maxHeight + 26;
  const pxW = Math.round(totalWidth + 20);
  const pxH = Math.round(totalHeight + 44);

  return `<svg id="tree" width="${pxW}" height="${pxH}" viewBox="-10 -34 ${pxW} ${pxH}" style="width:${pxW}px;height:${pxH}px" role="img" aria-label="B-tree pages">
    <defs>
      <filter id="glow" x="-40%" y="-40%" width="180%" height="180%">
        <feGaussianBlur stdDeviation="4" result="b" />
        <feMerge><feMergeNode in="b" /><feMergeNode in="SourceGraphic" /></feMerge>
      </filter>
    </defs>
    ${parts.join('')}
  </svg>`;
}

// ---------- timeline --------------------------------------------------------

const TYPE_META = {
  tokenize: { color: '#0972d5', tag: 'lexer' },
  parse: { color: '#3a9ef0', tag: 'parser' },
  plan: { color: '#b45309', tag: 'planner' },
  read: { color: '#187a42', tag: 'page' },
  access: { color: '#086ccc', tag: 'access' },
  probe: { color: '#086ccc', tag: 'probe' },
  wal: { color: '#c4381f', tag: 'wal' },
  commit: { color: '#c4381f', tag: 'commit' },
  result: { color: '#0972d5', tag: 'result' },
  error: { color: '#b91c1c', tag: 'error' },
};

export function densitySvg(steps) {
  const n = Math.max(steps.length, 1);
  const w = 100 / n;
  const bars = steps
    .map((s, i) => {
      const meta = TYPE_META[s.t] ?? { color: '#6f7a92' };
      return `<rect x="${i * w}" y="0" width="${Math.max(w, 0.02)}" height="10" fill="${meta.color}" />`;
    })
    .join('');
  // Two copies of the same bars: a dim base, and a bright copy clipped to the
  // cursor. Stepping then costs one attribute write instead of a re-render.
  return `<svg viewBox="0 0 100 10" preserveAspectRatio="none">
    <defs>
      <clipPath id="tl-clip" clipPathUnits="userSpaceOnUse">
        <rect id="tl-clip-rect" x="0" y="0" width="0" height="10" />
      </clipPath>
    </defs>
    <g opacity="0.26">${bars}</g>
    <g clip-path="url(#tl-clip)">${bars}</g>
  </svg>`;
}

export function stepDetail(step, index, total) {
  if (!step) {
    return '<div class="empty">Run a query to record a trace.</div>';
  }
  const meta = TYPE_META[step.t] ?? { color: '#6f7a92', tag: step.t };
  let desc = '';

  switch (step.t) {
    case 'tokenize':
      desc = `The lexer split the text into <b>${step.count}</b> tokens.`;
      break;
    case 'parse':
      desc = `The parser produced a <b>${esc(step.node)}</b> node.`;
      break;
    case 'plan':
      desc = `Planner picked <b>${esc(step.strategy)}</b>, estimating <b>${esc(step.pages ?? '?')}</b> pages and <b>${esc(step.rows ?? '?')}</b> rows.`;
      break;
    case 'read':
      desc = `Read page <b>#${step.page}</b> — a ${esc(step.kind)} page with ${step.size} ${step.kind === 'leaf' ? 'keys' : 'separators'}.`;
      break;
    case 'access':
      desc =
        step.method === 'index'
          ? `Probed <b>${esc(step.index)}</b> on <b>${esc(step.table)}</b> → ${step.rows} rows.`
          : `Scanned all of <b>${esc(step.table)}</b> → ${step.rows} rows survived the filter.`;
      break;
    case 'probe':
      desc = `Looked up <b>${esc(step.table)}.${esc(step.column)}</b> through its index → ${step.rows} rows.`;
      break;
    case 'wal':
      desc =
        step.kind === 'page'
          ? `WAL frame #${step.lsn}: page <b>#${step.page}</b> written ahead of the data file.`
          : `WAL frame #${step.lsn}: <b>commit</b> marker. Everything above is now durable.`;
      break;
    case 'commit':
      desc = `Commit applied <b>${step.pages}</b> page(s) at LSN ${step.lsn}.`;
      break;
    case 'result':
      desc = `Returned <b>${step.rows}</b> row(s).`;
      break;
    case 'error':
      desc = `<b>${esc(step.message)}</b>`;
      break;
    default:
      desc = esc(JSON.stringify(step));
  }

  return `
    <div>
      <span class="tag" style="background:${meta.color}22;color:${meta.color};border:1px solid ${meta.color}44">${esc(meta.tag)}</span>
      <span style="float:right;color:#6f7a92">${index + 1} / ${total}</span>
      <div class="desc">${desc}</div>
    </div>`;
}

// ---------- results ---------------------------------------------------------

export function resultsHtml(result) {
  if (!result) return '<div class="empty">No rows yet.</div>';
  const { columns, rows } = result;
  if (!rows.length) return '<div class="empty">0 rows returned.</div>';

  const head = `<tr>${columns.map((c) => `<th>${esc(c)}</th>`).join('')}</tr>`;
  const body = rows
    .map(
      (row) =>
        `<tr>${columns
          .map((c) => {
            const v = row[c];
            return v === undefined || v === null
              ? '<td class="null">NULL</td>'
              : `<td>${esc(v)}</td>`;
          })
          .join('')}</tr>`,
    )
    .join('');

  return `<table><thead>${head}</thead><tbody>${body}</tbody></table>`;
}
