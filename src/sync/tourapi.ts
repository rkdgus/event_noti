import type { Env } from '../env';
import type { EventInput } from '../domain/validate';
import { classifyRegion } from '../domain/region';
import type { Category } from '../domain/types';

// ---------------------------------------------------------------------------
// TourAPI (한국관광공사 국문 관광정보 KorService2) contract constants.
// UNVERIFIED: apis.data.go.kr was unreachable when this was written and no key
// existed yet. Check every value here against the KorService2 guide on
// data.go.kr (search "국문 관광정보 서비스_GW", KorService2) before first live run.
// ---------------------------------------------------------------------------
const BASE = 'https://apis.data.go.kr/B551011/KorService2';
// data.go.kr often refuses TLS connections from Cloudflare's network (HTTP 522/525 or a thrown error);
// its own samples use plain http. Fall back to http once when https cannot connect.
const BASE_HTTP = 'http://apis.data.go.kr/B551011/KorService2';
const CONNECT_FAIL = new Set([520, 521, 522, 523, 524, 525, 526]);
let useHttp = false;
/** Test hook. */
export function resetTourApiTransport(): void { useHttp = false; }
const EP_LIST = 'searchFestival2';
const EP_COMMON = 'detailCommon2'; // overview, homepage
const EP_INTRO = 'detailIntro2'; // playtime, usetimefestival, eventplace
const FESTIVAL_CONTENT_TYPE_ID = '15';
// Jeju filter. Legacy area code 39. Newer KorService2 may instead want the
// legal-district params (lDongRegnCd=50 for 제주특별자치도); swap here if areaCode is rejected.
const REGION_PARAMS: Record<string, string> = { areaCode: '39' };
const COMMON_PARAMS: Record<string, string> = { MobileOS: 'ETC', MobileApp: 'JejuEvents', _type: 'json' };
const PAGE_SIZE = 100;
const MAX_PAGES = 20;
// Free plan allows 50 external subrequests per invocation: budget ALL fetches (list pages + 2 per detailed item).
const MAX_FETCHES = 45;
// Ruling R6: query from today-365d (API eventStartDate semantics unverified) and filter end_date >= today locally.
const LOOKBACK_DAYS = 365;
const REMOVAL_MAX_RATIO = 0.3;
const REMOVAL_MIN_ROWS = 3;
// List item fields used: contentid, title, addr1, eventstartdate, eventenddate, firstimage.
// Detail fields used: overview, homepage (common); playtime, usetimefestival, eventplace (intro).
const DEFAULT_REGION = '제주시 동지역' as const;

export type TourItem = {
  contentid: string;
  title: string;
  addr1?: string;
  eventstartdate?: string;
  eventenddate?: string;
  firstimage?: string;
};
export type TourDetail = {
  overview?: string;
  homepage?: string;
  playtime?: string;
  usetimefestival?: string;
  eventplace?: string;
};
type Fetch = typeof fetch;
type Mapped = EventInput & { external_id: string; image_url: string | null };

class TourApiError extends Error {}

async function call(fetchFn: Fetch, key: string, endpoint: string, params: Record<string, string>): Promise<{ items: any[]; total: number }> {
  const qs = new URLSearchParams({ serviceKey: key, ...COMMON_PARAMS, ...params });
  let res: Response | undefined;
  if (!useHttp) {
    try {
      res = await fetchFn(`${BASE}/${endpoint}?${qs}`);
      if (CONNECT_FAIL.has(res.status)) res = undefined;
    } catch {
      res = undefined;
    }
    if (!res) useHttp = true; // sticky for this isolate: don't waste the fetch budget retrying https
  }
  if (!res) res = await fetchFn(`${BASE_HTTP}/${endpoint}?${qs}`);
  if (!res.ok) throw new TourApiError(`${endpoint} HTTP ${res.status}`);
  const text = await res.text();
  let json: any;
  try { json = JSON.parse(text); } catch { throw new TourApiError(`${endpoint} non-JSON body`); }
  const r = json?.response;
  if (r?.header?.resultCode !== '0000') throw new TourApiError(`${endpoint} resultCode ${r?.header?.resultCode}`);
  const raw = r.body?.items; // "" when empty
  const item = raw && typeof raw === 'object' ? raw.item : undefined;
  const items = Array.isArray(item) ? item : item && typeof item === 'object' ? [item] : [];
  return { items, total: Number(r.body?.totalCount ?? items.length) };
}

/** All Jeju festivals starting today or later. Throws on any failure. */
export async function fetchFestivals(key: string, today: string, fetchFn: Fetch = fetch): Promise<TourItem[]> {
  const out: TourItem[] = [];
  for (let page = 1; page <= MAX_PAGES; page++) {
    const { items, total } = await call(fetchFn, key, EP_LIST, {
      ...REGION_PARAMS, eventStartDate: shiftDays(today, -LOOKBACK_DAYS).replaceAll('-', ''),
      numOfRows: String(PAGE_SIZE), pageNum: String(page),
    });
    out.push(...items);
    if (items.length === 0 || out.length >= total) return out;
  }
  throw new TourApiError('too many pages');
}

function shiftDays(d: string, n: number): string {
  const t = new Date(`${d}T00:00:00Z`);
  t.setUTCDate(t.getUTCDate() + n);
  return t.toISOString().slice(0, 10);
}

const ymd = (s?: string): string | null => {
  const m = /^(\d{4})(\d{2})(\d{2})$/.exec((s ?? '').trim());
  return m ? `${m[1]}-${m[2]}-${m[3]}` : null;
};
const clip = (s: string | undefined, max: number): string | null => {
  const t = (s ?? '').trim();
  return t ? t.slice(0, max) : null;
};
const stripHtml = (s: string) =>
  s.replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]*>/g, '').replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&').trim();

function imageOf(url?: string): string | null {
  const u = (url ?? '').trim();
  if (!/^https?:\/\//i.test(u)) return null;
  return u.replace(/^http:\/\/(tong\.visitkorea\.or\.kr)/i, 'https://$1');
}

const CATEGORY_RULES: [Category, string[]][] = [
  ['스포츠·대회', ['마라톤', '철인', '트라이애슬론', '울트라', '트레일', '수영', '대회', '레이스', '걷기']],
  ['공연·전시', ['공연', '콘서트', '음악회', '연주회', '뮤지컬', '연극', '전시']],
  ['마켓', ['마켓', '장터']],
  ['체험·교육', ['체험']],
];

function categoryOf(title: string): Category {
  return CATEGORY_RULES.find(([, words]) => words.some((w) => title.includes(w)))?.[0] ?? '축제';
}

/** Maps a list item (+ optional detail). Returns end==start if the API end date is missing/invalid. */
export function mapItem(item: TourItem, detail?: TourDetail): Mapped {
  const start = ymd(item.eventstartdate) ?? '';
  let end = ymd(item.eventenddate) ?? start;
  if (end < start) end = start;
  const href = detail?.homepage ? /href=["']?(https?:\/\/[^"'\s>]+)/i.exec(detail.homepage)?.[1] : undefined;
  const bare = detail?.homepage && !href ? /^https?:\/\/\S+$/i.exec(detail.homepage.trim())?.[0] : undefined;
  const addr = [item.addr1].filter(Boolean).join(' ');
  const title = (item.title ?? '').trim().slice(0, 200);
  return {
    external_id: String(item.contentid),
    title,
    start_date: start,
    end_date: end,
    weekdays: null,
    time_text: clip(detail?.playtime && stripHtml(detail.playtime), 200),
    place_name: clip(detail?.eventplace && stripHtml(detail.eventplace), 200),
    address: clip(addr, 300),
    region: classifyRegion(item.addr1 ?? null) ?? DEFAULT_REGION,
    category: categoryOf(title),
    fee_text: clip(detail?.usetimefestival && stripHtml(detail.usetimefestival), 200),
    description: clip(detail?.overview && stripHtml(detail.overview), 2000),
    link_url: href ?? bare ?? null,
    submitter_contact: null,
    image_url: imageOf(item.firstimage),
  };
}

async function fetchDetail(fetchFn: Fetch, key: string, id: string): Promise<TourDetail | null> {
  try {
    const [c, i] = await Promise.all([
      call(fetchFn, key, EP_COMMON, { contentId: id }),
      call(fetchFn, key, EP_INTRO, { contentId: id, contentTypeId: FESTIVAL_CONTENT_TYPE_ID }),
    ]);
    return { ...(c.items[0] ?? {}), ...(i.items[0] ?? {}) };
  } catch (e) {
    console.warn('tourapi detail failed', id, String(e));
    return null; // description stays NULL, so a later run retries
  }
}

type DbRow = {
  id: number; external_id: string; title: string; start_date: string; end_date: string;
  address: string | null; image_url: string | null; description: string | null; admin_edited: number;
};

// Free plan allows 50 D1 queries per invocation; every statement in a batch counts as one.
const MAX_DB_STATEMENTS = 45;
const FIXED_QUERIES = 3; // SELECT existing, COUNT guard, removal UPDATE
const IDS_PER_STAMP = 90; // D1 caps bound parameters at 100 per statement
const ROWS_PER_INSERT = 6; // 15 params per row

const INSERT_COLS = `(source, external_id, status, title, start_date, end_date, time_text, place_name, address,
  region, category, fee_text, description, image_url, link_url, last_seen_at, source_removed)`;
const INSERT_ROW = "('tourapi', ?, 'approved', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)";

export async function syncTourApi(
  env: Env, today: string, fetchFn: Fetch = fetch,
): Promise<{ upserted: number; removed: number; skipped: boolean; removalSkipped?: boolean; deferred?: number }> {
  const skipped = { upserted: 0, removed: 0, skipped: true };
  let fetches = 0;
  const rawFetch = fetchFn;
  fetchFn = ((...a: Parameters<Fetch>) => { fetches++; return rawFetch(...a); }) as Fetch;
  if (!env.TOURAPI_KEY) { console.warn('TOURAPI_KEY missing; skipping TourAPI sync'); return skipped; }
  let items: TourItem[];
  try {
    items = await fetchFestivals(env.TOURAPI_KEY, today, fetchFn);
  } catch (e) {
    console.warn('tourapi sync skipped', String(e));
    return skipped;
  }
  const db = env.DB;
  const { results } = await db
    .prepare("SELECT id, external_id, title, start_date, end_date, address, image_url, description, admin_edited FROM events WHERE source = 'tourapi'")
    .all<DbRow>();
  const existing = new Map(results.map((r) => [r.external_id, r]));
  const stamp = new Date().toISOString();
  const stampIds: number[] = [];
  const inserts: unknown[][] = [];
  const updates: D1PreparedStatement[] = [];
  // Stamp statements are reserved up front for the worst case (every item is an existing row).
  const writeBudget = MAX_DB_STATEMENTS - FIXED_QUERIES - Math.ceil(items.length / IDS_PER_STAMP);
  const writes = (ins: number, upd: number) => Math.ceil(ins / ROWS_PER_INSERT) + upd;
  let upserted = 0;
  let deferred = 0;

  for (const item of items) {
    const base = mapItem(item);
    if (!base.external_id || !base.title || !base.start_date || base.end_date < today) continue;
    const row = existing.get(base.external_id);
    if (row?.admin_edited) { stampIds.push(row.id); continue; }
    const changed = !row || row.title !== base.title || row.start_date !== base.start_date ||
      row.end_date !== base.end_date || row.address !== base.address || row.image_url !== base.image_url;
    const wantDetail = (changed || row?.description == null) && fetches + 2 <= MAX_FETCHES;
    if (row && !changed && !wantDetail) { stampIds.push(row.id); continue; }
    // Needs its own write; if this run's D1 budget is spent, leave it for the next run.
    if (writes(inserts.length + (row ? 0 : 1), updates.length + (row ? 1 : 0)) > writeBudget) { deferred++; continue; }
    const detail = wantDetail ? await fetchDetail(fetchFn, env.TOURAPI_KEY, base.external_id) : null;
    const m = detail ? mapItem(item, detail) : base;
    // '' marks "detailed, nothing to say" so the row is not re-detailed forever.
    const desc = detail ? (m.description ?? '') : null;
    upserted++;
    if (!row) {
      inserts.push([m.external_id, m.title, m.start_date, m.end_date, m.time_text, m.place_name, m.address, m.region,
        m.category, m.fee_text, desc, m.image_url, m.link_url, stamp]);
    } else {
      updates.push(db.prepare(
        `UPDATE events SET title = ?2, start_date = ?3, end_date = ?4, address = ?5, region = ?6, image_url = ?7, category = ?15,
          time_text = CASE WHEN ?1 = 1 THEN ?8 ELSE time_text END,
          place_name = CASE WHEN ?1 = 1 THEN ?9 ELSE place_name END,
          fee_text = CASE WHEN ?1 = 1 THEN ?10 ELSE fee_text END,
          description = CASE WHEN ?1 = 1 THEN ?11 ELSE description END,
          link_url = CASE WHEN ?1 = 1 THEN ?12 ELSE link_url END,
          last_seen_at = ?13, source_removed = 0, updated_at = datetime('now')
         WHERE id = ?14`,
      ).bind(detail ? 1 : 0, m.title, m.start_date, m.end_date, m.address, m.region, m.image_url,
        m.time_text, m.place_name, m.fee_text, desc, m.link_url, stamp, row.id, m.category));
    }
  }
  const stmts: D1PreparedStatement[] = [...updates];
  for (let i = 0; i < inserts.length; i += ROWS_PER_INSERT) {
    const chunk = inserts.slice(i, i + ROWS_PER_INSERT);
    stmts.push(db.prepare(`INSERT INTO events ${INSERT_COLS} VALUES ${chunk.map(() => INSERT_ROW).join(', ')}`).bind(...chunk.flat()));
  }
  for (let i = 0; i < stampIds.length; i += IDS_PER_STAMP) {
    const ids = stampIds.slice(i, i + IDS_PER_STAMP);
    stmts.push(db.prepare(`UPDATE events SET last_seen_at = ?, source_removed = 0 WHERE id IN (${ids.map(() => '?').join(',')})`).bind(stamp, ...ids));
  }
  if (stmts.length) await db.batch(stmts);
  // Items deferred to the next run were not stamped, so this run cannot judge removals.
  if (deferred) {
    console.warn(`tourapi: ${deferred} items deferred to next run (D1 budget); removal skipped`);
    return { upserted, removed: 0, skipped: false, removalSkipped: true, deferred };
  }
  // An empty (but successful) list is not trusted as proof that everything was removed.
  if (!items.length) return { upserted, removed: 0, skipped: false };
  const c = await db
    .prepare(
      `SELECT COUNT(*) AS visible, COALESCE(SUM(last_seen_at IS NULL OR last_seen_at != ?), 0) AS unseen
       FROM events WHERE source = 'tourapi' AND end_date >= ? AND source_removed = 0`,
    )
    .bind(stamp, today)
    .first<{ visible: number; unseen: number }>();
  if (c && c.unseen > REMOVAL_MIN_ROWS && c.unseen > c.visible * REMOVAL_MAX_RATIO) {
    console.warn(`tourapi: removal skipped, would flag ${c.unseen} of ${c.visible} rows`);
    return { upserted, removed: 0, skipped: false, removalSkipped: true };
  }
  return { upserted, removed: await markUnseenRemoved(db, stamp, today), skipped: false };
}

/** Flags tourapi rows still running but not stamped by this run. */
export async function markUnseenRemoved(db: D1Database, runStamp: string, today: string): Promise<number> {
  const r = await db
    .prepare(
      `UPDATE events SET source_removed = 1, updated_at = datetime('now')
       WHERE source = 'tourapi' AND end_date >= ? AND source_removed = 0
         AND (last_seen_at IS NULL OR last_seen_at != ?)`,
    )
    .bind(today, runStamp)
    .run();
  return r.meta.changes ?? 0;
}
