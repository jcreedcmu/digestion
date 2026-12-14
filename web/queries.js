// The fixed query set from PLAN.md. `p` is the fixture's params.json.
export function querySet(p) {
  return [
    { n: 1, sql: 'SELECT count(*) FROM sqlite_schema' },
    { n: 2, sql: 'SELECT * FROM a WHERE id = ?', bind: [p.pointId] },
    { n: 3, sql: 'SELECT id, name FROM a WHERE id BETWEEN ? AND ? ORDER BY id', bind: [p.rangeLo, p.rangeLo + 100] },
    { n: 4, sql: 'SELECT * FROM a WHERE name = ? ORDER BY id', bind: [p.name] },
    {
      n: 5,
      sql: 'SELECT a.id, a.name, b.seq, b.qty, b.note FROM a JOIN b ON b.a_id = a.id WHERE a.id = ? ORDER BY b.seq',
      bind: [p.joinId],
    },
    {
      n: 6,
      sql: 'SELECT a_id, count(*), sum(qty) FROM b WHERE a_id BETWEEN ? AND ? GROUP BY a_id ORDER BY a_id',
      bind: [p.aggLo, p.aggLo + 500],
    },
    { n: 7, sql: 'SELECT rowid FROM a_fts WHERE a_fts MATCH ? ORDER BY rowid', bind: [p.ftsTerm] },
    {
      n: 8,
      sql: 'SELECT id, score FROM a WHERE id BETWEEN ? AND ? ORDER BY score, id',
      bind: [p.sortLo, p.sortLo + 100],
    },
  ];
}

// Point lookup near the end of `a`, used by check 5 to force reads of uncached pages.
export function probeQuery(p) {
  return { sql: 'SELECT * FROM a WHERE id = ?', bind: [p.rows - 3] };
}

export function runQuery(db, q) {
  return db.exec({ sql: q.sql, bind: q.bind, rowMode: 'array', returnValue: 'resultRows' });
}
