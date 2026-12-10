export type NewsSource = {
  id: number; name: string; rss_url: string; enabled: number; last_fetched_at: string | null; last_error: string | null;
};
export type NewsState = 'new' | 'excluded' | 'converted' | 'failed';
export type NewsItem = {
  id: number; source_id: number | null; url: string; title: string | null; published_at: string | null;
  state: NewsState; reason: string | null; created_at: string; source_name?: string | null;
};

export async function listSources(db: D1Database): Promise<NewsSource[]> {
  return (await db.prepare('SELECT * FROM news_sources ORDER BY id').all<NewsSource>()).results;
}

export async function addSource(db: D1Database, name: string, rss_url: string): Promise<'ok' | 'duplicate'> {
  try {
    await db.prepare('INSERT INTO news_sources (name, rss_url) VALUES (?, ?)').bind(name, rss_url).run();
    return 'ok';
  } catch (e) {
    if (String((e as Error)?.message ?? e).includes('UNIQUE')) return 'duplicate';
    throw e;
  }
}

export async function setSourceEnabled(db: D1Database, id: number, enabled: boolean): Promise<void> {
  await db.prepare('UPDATE news_sources SET enabled = ? WHERE id = ?').bind(enabled ? 1 : 0, id).run();
}

export async function recordFetch(db: D1Database, id: number, error: string | null): Promise<void> {
  await db
    .prepare("UPDATE news_sources SET last_fetched_at = datetime('now'), last_error = ? WHERE id = ?")
    .bind(error, id)
    .run();
}

export async function insertNewsItem(
  db: D1Database,
  i: { source_id: number | null; url: string; title: string | null; published_at: string | null; state: NewsState; reason?: string | null },
): Promise<number | null> {
  const r = await db
    .prepare('INSERT OR IGNORE INTO news_items (source_id, url, title, published_at, state, reason) VALUES (?, ?, ?, ?, ?, ?)')
    .bind(i.source_id, i.url, i.title, i.published_at, i.state, i.reason ?? null)
    .run();
  return r.meta.changes ? (r.meta.last_row_id as number) : null;
}

export async function setItemState(db: D1Database, id: number, state: NewsState, reason?: string | null): Promise<void> {
  await db.prepare('UPDATE news_items SET state = ?, reason = ? WHERE id = ?').bind(state, reason ?? null, id).run();
}

export async function getItem(db: D1Database, id: number): Promise<NewsItem | null> {
  return db.prepare('SELECT * FROM news_items WHERE id = ?').bind(id).first<NewsItem>();
}

export async function listItems(db: D1Database, f: { state?: NewsState; limit: number }): Promise<NewsItem[]> {
  const where = f.state ? 'WHERE i.state = ?' : '';
  const stmt = db.prepare(
    `SELECT i.*, s.name AS source_name FROM news_items i LEFT JOIN news_sources s ON s.id = i.source_id
     ${where} ORDER BY i.id DESC LIMIT ?`,
  );
  const r = await (f.state ? stmt.bind(f.state, f.limit) : stmt.bind(f.limit)).all<NewsItem>();
  return r.results;
}

// Enabled sources, least recently fetched first (never-fetched first).
export async function listDueSources(db: D1Database, limit: number): Promise<NewsSource[]> {
  const r = await db
    .prepare('SELECT * FROM news_sources WHERE enabled = 1 ORDER BY last_fetched_at IS NOT NULL, last_fetched_at, id LIMIT ?')
    .bind(limit)
    .all<NewsSource>();
  return r.results;
}

export async function listOldestNew(db: D1Database, limit: number): Promise<NewsItem[]> {
  const r = await db.prepare("SELECT * FROM news_items WHERE state = 'new' ORDER BY id LIMIT ?").bind(limit).all<NewsItem>();
  return r.results;
}
