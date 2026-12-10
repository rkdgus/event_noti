import type { Env } from '../env';
import { findDuplicateEvent, insertEvent } from '../db/events';
import {
  excludeStaleNew, existingUrls, insertNewsItemsStatements, listDueSources, listNewestNew, recordFetch, setItemState,
} from '../db/news';
import { addDays } from '../domain/dates';
import { classifyRegion } from '../domain/region';
import { articleText } from './article';
import { makeExtractor, type Extractor } from './extract';
import { looksLikeEvent } from './filter';
import { parseRss, type RssItem } from './rss';

// Free plan: 50 subrequests and 50 D1 queries per invocation. Budget both.
const MAX_FETCHES = 45;
// Every D1 statement counts as one query, including each statement inside a batch.
const MAX_DB_QUERIES = 40;
const MAX_SOURCES = 2;
const MAX_ITEMS_PER_FEED = 30;
// Workers AI free allowance is small; keep per-run extractions low.
const MAX_EXTRACTIONS = 6;
const STALE_DAYS = 3;
const FETCH_TIMEOUT_MS = 10_000;
const STALE_REASON = '오래된 기사';
const DUP_REASON = '중복';
const REASONS = new Set(['행사 아님', '날짜 없음', '이미 끝난 행사', 'AI 응답 해석 실패', STALE_REASON]);
const DEFAULT_REGION = '제주시 동지역' as const;

export type CollectResult = { fetched: number; candidates: number; created: number; excluded: number; failed: number };
type Deps = { fetchFn?: typeof fetch; extractor?: Extractor; maxFetches?: number; maxDbQueries?: number; maxExtractions?: number };

class BudgetExceeded extends Error {}
class DbBudgetExceeded extends Error {}

/** Newest first by published_at (undated items keep feed order, after dated ones), capped. */
function newestItems(items: RssItem[]): RssItem[] {
  const seen = new Set<string>();
  const uniq = items.filter((i) => (seen.has(i.url) ? false : (seen.add(i.url), true)));
  return uniq
    .map((it, i) => ({ it, i }))
    .sort((a, b) => {
      const pa = a.it.published_at, pb = b.it.published_at;
      if (pa && pb && pa !== pb) return pa < pb ? 1 : -1;
      if (!!pa !== !!pb) return pa ? -1 : 1;
      return a.i - b.i;
    })
    .slice(0, MAX_ITEMS_PER_FEED)
    .map((x) => x.it);
}

export async function collectNews(env: Env, today: string, deps: Deps = {}): Promise<CollectResult> {
  const limit = deps.maxFetches ?? MAX_FETCHES;
  const base = deps.fetchFn ?? ((...a: Parameters<typeof fetch>) => fetch(...a));
  let used = 0;
  const fetchFn = (async (input: any, init?: RequestInit) => {
    if (used >= limit) throw new BudgetExceeded();
    used++;
    return base(input, { ...init, signal: init?.signal ?? AbortSignal.timeout(FETCH_TIMEOUT_MS) });
  }) as typeof fetch;
  const qmax = deps.maxDbQueries ?? MAX_DB_QUERIES;
  let queries = 0;
  const take = (n = 1) => {
    if (queries + n > qmax) throw new DbBudgetExceeded();
    queries += n;
  };
  const db = env.DB;
  const perItem = env.EXTRACTOR === 'claude' && !deps.extractor ? 2 : 1;
  const r: CollectResult = { fetched: 0, candidates: 0, created: 0, excluded: 0, failed: 0 };

  try {
    take();
    const sources = await listDueSources(db, MAX_SOURCES);
    for (const s of sources) {
      if (used >= limit) break;
      take(); // reserved for recordFetch, so a source is always marked fetched once work starts
      let error: string | null = null;
      let deferred = false;
      try {
        const res = await fetchFn(s.rss_url);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const items = newestItems(parseRss(await res.text()));
        if (items.length) {
          take();
          const have = await existingUrls(db, items.map((i) => i.url));
          const fresh = items.filter((i) => !have.has(i.url)).map((it) => {
            const keep = looksLikeEvent(it.title, it.summary);
            return {
              source_id: s.id, url: it.url, title: it.title, published_at: it.published_at,
              state: keep ? ('new' as const) : ('excluded' as const), reason: keep ? null : '키워드 없음',
            };
          });
          const stmts = insertNewsItemsStatements(db, fresh);
          if (stmts.length) {
            take(stmts.length);
            await db.batch(stmts);
          }
          for (const f of fresh) {
            if (f.state === 'new') r.candidates++;
            else r.excluded++;
          }
        }
        r.fetched++;
      } catch (e) {
        if (e instanceof DbBudgetExceeded) deferred = true; // leave the source due for the next run
        else if (e instanceof BudgetExceeded) error = '호출 한도 초과';
        else error = String((e as Error)?.message ?? e).slice(0, 200);
      } finally {
        if (!deferred) {
          try {
            await recordFetch(db, s.id, error);
          } catch (e) {
            console.warn('news: recordFetch failed', s.id, String(e));
          }
        }
      }
      if (deferred) return r;
    }

    take();
    await excludeStaleNew(db, addDays(today, -STALE_DAYS), STALE_REASON);

    let extractor: Extractor;
    try {
      extractor = deps.extractor ?? makeExtractor(env, fetchFn);
    } catch {
      return r; // misconfigured extractor: RSS ingestion done, items stay 'new'
    }
    take();
    for (const item of await listNewestNew(db, deps.maxExtractions ?? MAX_EXTRACTIONS)) {
      if (used + perItem > limit) break;
      if (queries + 3 > qmax) break;
      let text: string;
      try {
        const res = await fetchFn(item.url);
        if (!res.ok) throw new Error('기사 가져오기 실패');
        text = await articleText(await res.text());
      } catch (e) {
        if (e instanceof BudgetExceeded) break;
        // Article unreachable or timed out. Fixed text only: never persist anything from the article.
        take();
        await setItemState(db, item.id, 'failed', '기사 가져오기 실패');
        r.failed++;
        continue;
      }
      let x;
      try {
        x = await extractor.extract({ title: item.title ?? '', text, published_at: item.published_at, today });
      } catch (e) {
        // AI unavailable (e.g. daily allowance used up): keep the item 'new' and retry next run.
        console.warn('news: extractor failed, stopping run', String(e));
        break;
      }
      try {
        if (!x.is_event) {
          take();
          await setItemState(db, item.id, 'excluded', REASONS.has(x.reason) ? x.reason : '행사 아님');
          r.excluded++;
          continue;
        }
        take();
        if (await findDuplicateEvent(db, x)) {
          // Same event already known (approved, pending or rejected): don't create another draft.
          take();
          await setItemState(db, item.id, 'excluded', DUP_REASON);
          r.excluded++;
          continue;
        }
        take(2);
        await insertEvent(db, {
          source: 'news', status: 'pending', news_item_id: item.id,
          title: x.title, start_date: x.start_date, end_date: x.end_date, weekdays: x.weekdays,
          time_text: x.time_text, place_name: x.place_name, address: x.address,
          region: x.region ?? classifyRegion(x.address) ?? DEFAULT_REGION,
          category: x.category, fee_text: x.fee_text, description: x.summary || null,
          link_url: item.url, submitter_contact: null,
        });
        await setItemState(db, item.id, 'converted');
        r.created++;
      } catch (e) {
        if (e instanceof DbBudgetExceeded) break;
        console.warn('news: saving item failed', item.id, String(e));
        try {
          take();
          await setItemState(db, item.id, 'failed', '처리 중 오류');
          r.failed++;
        } catch {
          break;
        }
      }
    }
  } catch (e) {
    if (!(e instanceof DbBudgetExceeded)) throw e;
  }
  return r;
}
