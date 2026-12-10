import type { Category, Region, Source, Status, Weekday } from '../domain/types';
import { formatWeekdays, nextOccurrence, occursInRange, parseWeekdays } from '../domain/dates';
import type { EventInput } from '../domain/validate';

export type EventRow = {
  id: number;
  source: Source;
  external_id: string | null;
  status: Status;
  title: string;
  start_date: string;
  end_date: string;
  weekdays: Weekday[] | null;
  time_text: string | null;
  place_name: string | null;
  address: string | null;
  region: Region | null;
  category: Category | null;
  fee_text: string | null;
  description: string | null;
  image_url: string | null;
  link_url: string | null;
  submitter_contact: string | null;
  admin_edited: number;
  last_seen_at: string | null;
  source_removed: number;
  news_item_id: number | null;
  created_at: string;
  updated_at: string;
};

type RawRow = Omit<EventRow, 'weekdays'> & { weekdays: string | null };

function toRow(r: RawRow): EventRow {
  return { ...r, weekdays: parseWeekdays(r.weekdays) };
}

export async function listPublic(
  db: D1Database,
  f: { from: string; to: string; region?: Region; category?: Category; today: string },
): Promise<(EventRow & { next: string })[]> {
  const where = ["status = 'approved'", 'source_removed = 0', 'end_date >= ?', 'start_date <= ?', 'end_date >= ?'];
  const args: unknown[] = [f.today, f.to, f.from];
  if (f.region) { where.push('region = ?'); args.push(f.region); }
  if (f.category) { where.push('category = ?'); args.push(f.category); }
  const { results } = await db
    .prepare(`SELECT * FROM events WHERE ${where.join(' AND ')}`)
    .bind(...args)
    .all<RawRow>();
  const lo = f.from > f.today ? f.from : f.today;
  const out: (EventRow & { next: string })[] = [];
  for (const raw of results) {
    const e = toRow(raw);
    if (!occursInRange(e, lo, f.to)) continue;
    const next = nextOccurrence(e, lo);
    if (next) out.push({ ...e, next });
  }
  out.sort((a, b) => (a.next < b.next ? -1 : a.next > b.next ? 1 : a.title.localeCompare(b.title, 'ko')));
  return out;
}

export async function getPublic(db: D1Database, id: number, today: string): Promise<EventRow | null> {
  const r = await db
    .prepare("SELECT * FROM events WHERE id = ? AND status = 'approved' AND source_removed = 0 AND end_date >= ?")
    .bind(id, today)
    .first<RawRow>();
  return r ? toRow(r) : null;
}

export async function getById(db: D1Database, id: number): Promise<EventRow | null> {
  const r = await db.prepare('SELECT * FROM events WHERE id = ?').bind(id).first<RawRow>();
  return r ? toRow(r) : null;
}

export async function insertEvent(
  db: D1Database,
  input: EventInput & {
    source: Source; status: Status;
    image_url?: string | null; external_id?: string | null; news_item_id?: number | null;
  },
): Promise<number> {
  const r = await db
    .prepare(
      `INSERT INTO events (source, external_id, status, title, start_date, end_date, weekdays, time_text,
        place_name, address, region, category, fee_text, description, image_url, link_url,
        submitter_contact, news_item_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(
      input.source, input.external_id ?? null, input.status, input.title, input.start_date, input.end_date,
      formatWeekdays(input.weekdays), input.time_text, input.place_name, input.address, input.region,
      input.category, input.fee_text, input.description, input.image_url ?? null, input.link_url,
      input.submitter_contact, input.news_item_id ?? null,
    )
    .run();
  return r.meta.last_row_id as number;
}

export async function updateEvent(
  db: D1Database,
  id: number,
  input: EventInput & { image_url?: string | null },
): Promise<void> {
  await db
    .prepare(
      `UPDATE events SET title = ?, start_date = ?, end_date = ?, weekdays = ?, time_text = ?,
        place_name = ?, address = ?, region = ?, category = ?, fee_text = ?, description = ?,
        image_url = CASE WHEN ? = 1 THEN ? ELSE image_url END, link_url = ?, submitter_contact = ?,
        admin_edited = CASE WHEN source = 'tourapi' THEN 1 ELSE admin_edited END,
        updated_at = datetime('now')
       WHERE id = ?`,
    )
    .bind(
      input.title, input.start_date, input.end_date, formatWeekdays(input.weekdays), input.time_text,
      input.place_name, input.address, input.region, input.category, input.fee_text, input.description,
      input.image_url === undefined ? 0 : 1, input.image_url ?? null, input.link_url, input.submitter_contact, id,
    )
    .run();
}

export async function setStatus(db: D1Database, id: number, status: Status): Promise<void> {
  await db.prepare("UPDATE events SET status = ?, updated_at = datetime('now') WHERE id = ?").bind(status, id).run();
}

export async function setSourceRemoved(db: D1Database, id: number, removed: boolean): Promise<void> {
  await db
    .prepare("UPDATE events SET source_removed = ?, updated_at = datetime('now') WHERE id = ?")
    .bind(removed ? 1 : 0, id)
    .run();
}

export async function deleteEvent(db: D1Database, id: number): Promise<void> {
  await db.prepare('DELETE FROM events WHERE id = ?').bind(id).run();
}

export async function listAdmin(
  db: D1Database,
  f: { status?: Status; source?: Source; removed?: boolean; limit: number },
): Promise<EventRow[]> {
  const where: string[] = [];
  const args: unknown[] = [];
  if (f.status) { where.push('status = ?'); args.push(f.status); }
  if (f.source) { where.push('source = ?'); args.push(f.source); }
  if (f.removed !== undefined) { where.push('source_removed = ?'); args.push(f.removed ? 1 : 0); }
  const sql = `SELECT * FROM events${where.length ? ' WHERE ' + where.join(' AND ') : ''} ORDER BY id DESC LIMIT ?`;
  const { results } = await db.prepare(sql).bind(...args, f.limit).all<RawRow>();
  return results.map(toRow);
}

export async function countPending(db: D1Database): Promise<number> {
  const r = await db.prepare("SELECT count(*) AS n FROM events WHERE status = 'pending'").first<{ n: number }>();
  return r?.n ?? 0;
}

function normTitle(t: string): string {
  return t
    .replace(/^\s*제\s*\d+\s*회\s*/, '')
    .replace(/[^\p{L}\p{N}]/gu, '')
    .toLowerCase();
}

function sharesSubstring(a: string, b: string, n = 4): boolean {
  if (a.length < n || b.length < n) return false;
  for (let i = 0; i + n <= a.length; i++) if (b.includes(a.slice(i, i + n))) return true;
  return false;
}

function isPossibleDuplicate(e: { id: number; start_date: string; end_date: string }, mine: string, r: RawRow): boolean {
  return r.id !== e.id && r.status !== 'rejected' && r.start_date <= e.end_date && r.end_date >= e.start_date &&
    sharesSubstring(mine, normTitle(r.title));
}

/** Stricter normalization for automatic dedupe: drop years, 학년도/년, 제N회/N회 anywhere. */
export function dedupeKey(t: string): string {
  return t
    .replace(/(19|20)\d{2}\s*(학년도|년도|년)?/g, '')
    .replace(/제?\s*\d+\s*회/g, '')
    .replace(/[^\p{L}\p{N}]/gu, '')
    .toLowerCase();
}

function bigrams(s: string): string[] {
  const out: string[] = [];
  for (let i = 0; i + 2 <= s.length; i++) out.push(s.slice(i, i + 2));
  return out;
}

/** True when two titles very likely name the same event (containment or bigram Dice >= 0.7). */
export function sameEventTitle(a: string, b: string): boolean {
  const x = dedupeKey(a), y = dedupeKey(b);
  if (x.length < 4 || y.length < 4) return x === y && x.length > 0;
  if (x === y || x.includes(y) || y.includes(x)) return true;
  const bx = bigrams(x), by = bigrams(y);
  const pool = new Map<string, number>();
  for (const g of by) pool.set(g, (pool.get(g) ?? 0) + 1);
  let hit = 0;
  for (const g of bx) {
    const n = pool.get(g) ?? 0;
    if (n > 0) { hit++; pool.set(g, n - 1); }
  }
  return (2 * hit) / (bx.length + by.length) >= 0.7;
}

/** Id of an existing event (any status, incl. rejected) with overlapping dates and the same title, or null. One D1 query. */
export async function findDuplicateEvent(
  db: D1Database,
  e: { title: string; start_date: string; end_date: string },
): Promise<number | null> {
  const { results } = await db
    .prepare('SELECT id, title FROM events WHERE start_date <= ? AND end_date >= ?')
    .bind(e.end_date, e.start_date)
    .all<{ id: number; title: string }>();
  return results.find((r) => sameEventTitle(e.title, r.title))?.id ?? null;
}

export async function findPossibleDuplicates(
  db: D1Database,
  e: { id: number; title: string; start_date: string; end_date: string },
): Promise<EventRow[]> {
  const { results } = await db
    .prepare("SELECT * FROM events WHERE id != ? AND status != 'rejected' AND start_date <= ? AND end_date >= ?")
    .bind(e.id, e.end_date, e.start_date)
    .all<RawRow>();
  const mine = normTitle(e.title);
  return results.filter((r) => isPossibleDuplicate(e, mine, r)).map(toRow);
}

/** Pending rows (up to `limit`) with duplicate hints, in a constant number of D1 queries. */
export async function listPendingWithDuplicates(
  db: D1Database,
  limit: number,
): Promise<{ total: number; items: { e: EventRow; dups: EventRow[] }[] }> {
  const [total, pending] = await Promise.all([
    countPending(db),
    db.prepare("SELECT * FROM events WHERE status = 'pending' ORDER BY start_date DESC, id DESC LIMIT ?").bind(limit).all<RawRow>(),
  ]);
  const rows = pending.results;
  if (!rows.length) return { total, items: [] };
  const lo = rows.reduce((m, r) => (r.start_date < m ? r.start_date : m), rows[0].start_date);
  const hi = rows.reduce((m, r) => (r.end_date > m ? r.end_date : m), rows[0].end_date);
  const { results: cands } = await db
    .prepare("SELECT * FROM events WHERE status != 'rejected' AND start_date <= ? AND end_date >= ?")
    .bind(hi, lo)
    .all<RawRow>();
  return {
    total,
    items: rows.map((raw) => {
      const mine = normTitle(raw.title);
      return { e: toRow(raw), dups: cands.filter((r) => isPossibleDuplicate(raw, mine, r)).map(toRow) };
    }),
  };
}
