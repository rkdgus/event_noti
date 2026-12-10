// Wraps a D1Database and counts executed statements (each statement in a batch counts as one).
export function countingDb(db: D1Database, opts: { failOn?: RegExp } = {}) {
  let n = 0;
  const wrap = (s: D1PreparedStatement, sql: string): D1PreparedStatement =>
    new Proxy(s, {
      get(t, p) {
        if (p === '__raw') return t;
        if (p === 'bind') return (...a: unknown[]) => wrap(t.bind(...a), sql);
        const v = (t as any)[p];
        if (p === 'run' || p === 'all' || p === 'first' || p === 'raw') {
          return (...a: unknown[]) => {
            n++;
            if (opts.failOn?.test(sql)) return Promise.reject(new Error('D1 forced failure'));
            return v.apply(t, a);
          };
        }
        return typeof v === 'function' ? v.bind(t) : v;
      },
    });
  const proxy = new Proxy(db, {
    get(t, p) {
      if (p === 'prepare') return (q: string) => wrap(t.prepare(q), q);
      if (p === 'batch') return (ss: D1PreparedStatement[]) => { n += ss.length; return t.batch(ss.map((s) => (s as any).__raw ?? s)); };
      const v = (t as any)[p];
      return typeof v === 'function' ? v.bind(t) : v;
    },
  });
  return { db: proxy as D1Database, count: () => n, reset: () => { n = 0; } };
}
