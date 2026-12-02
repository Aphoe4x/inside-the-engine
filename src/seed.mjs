// A small, deterministic demo database so the first paint is never empty.
//
// Rows are deliberately compact: the engine splits a leaf at >100 entries, and
// a leaf must fit in 4096 bytes, so wide text columns would overflow before the
// split could happen. Short values keep ~100 entries per page.
//
//   240 users  -> 3 leaf pages + 1 internal root
//   300 orders -> 4 leaf pages + 1 internal root

const CITIES = ['Lagos', 'Abuja', 'Ibadan', 'Kano', 'Enugu'];

const NAMES = [
  'Ada', 'Ade', 'Amaka', 'Bisi', 'Chidi', 'Emeka', 'Femi', 'Grace',
  'Hauwa', 'Ife', 'Kunle', 'Musa', 'Ngozi', 'Obi', 'Sade', 'Tunde',
  'Uche', 'Yemi', 'Zara', 'Dami',
];

/** Deterministic PRNG so every visitor sees the same tree. */
function rng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

export function seed(db) {
  db.execSql(`CREATE TABLE users (id INTEGER PRIMARY KEY, name TEXT, city TEXT)`);
  db.execSql(`CREATE TABLE orders (id INTEGER PRIMARY KEY, user_id INTEGER, total INTEGER)`);
  db.execSql(`CREATE INDEX idx_users_city ON users (city)`);
  db.execSql(`CREATE INDEX idx_orders_user ON orders (user_id)`);

  const rand = rng(20261120);

  for (let id = 1; id <= 240; id++) {
    db.insert('users', {
      id,
      name: `${NAMES[id % NAMES.length]}${id}`,
      city: CITIES[Math.floor(rand() * CITIES.length)],
    });
  }

  for (let id = 1; id <= 300; id++) {
    db.insert('orders', {
      id,
      user_id: 1 + Math.floor(rand() * 240),
      total: 2500 + Math.floor(rand() * 97500),
    });
  }

  db.commit();
  return db;
}

export const EXAMPLES = [
  {
    id: 'seek',
    label: 'Primary-key seek',
    sql: `SELECT id, name, city FROM users WHERE id = 137`,
    note: 'One descent down the B-tree: root, then the leaf that owns key 137.',
  },
  {
    id: 'secondary',
    label: 'Secondary index',
    sql: `SELECT id, name FROM users WHERE city = 'Lagos'`,
    note: 'Probe idx_users_city for the bucket, then fetch each row id from the table tree.',
  },
  {
    id: 'scan',
    label: 'Full scan',
    sql: `SELECT city, COUNT(*) AS people\nFROM users\nGROUP BY city`,
    note: 'Nothing to probe, so every leaf page is read and rows are grouped afterwards.',
  },
  {
    id: 'join',
    label: 'Index nested-loop join',
    sql: `SELECT users.name, orders.total\nFROM users\nJOIN orders ON users.id = orders.user_id\nWHERE orders.total > 90000`,
    note: 'Per user, probe idx_orders_user instead of scanning all 300 orders.',
  },
  {
    id: 'like',
    label: 'LIKE prefix',
    sql: `SELECT id, name FROM users WHERE name LIKE 'A%'`,
    note: 'LIKE is not indexed here, so the filter runs row by row during a scan.',
  },
  {
    id: 'write',
    label: 'Write path + WAL',
    sql: `INSERT INTO users (name, city) VALUES ('Zainab', 'Kano')`,
    note: 'The leaf page changes, WAL frames land, then the commit makes it durable.',
  },
];
