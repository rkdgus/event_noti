import type { Env } from '../env';
import { insertEvent } from '../db/events';
import { insertNewsItem, listDueSources, listOldestNew, recordFetch, setItemState } from '../db/news';
import { classifyRegion } from '../domain/region';
import { articleText } from './article';
import { makeExtractor, type Extractor } from './extract';
import { looksLikeEvent } from './filter';
import { parseRss } from './rss';

// Free plan: 50 subrequests per invocation. Budget every external fetch.
const MAX_FETCHES = 45;
const MAX_SOURCES = 2;
const MAX_EXTRACTIONS = 5;
const REASONS = new Set(['행사 아님', '날짜 없음', '이미 끝난 행사', 'AI 응답 해석 실패']);
const DEFAULT_REGION = '제주시 동지역' as const;

export type CollectResult = { fetched: number; candidates: number; created: number; excluded: number; failed: number };
type Deps = { fetchFn?: typeof fetch; extractor?: Extractor; maxFetches?: number };

class BudgetExceeded extends Error {}

export async function collectNews(env: Env, today: string, deps: Deps = {}): Promise<CollectResult> {
  const limit = deps.maxFetches ?? MAX_FETCHES;
  const base = deps.fetchFn ?? ((...a: Parameters<typeof fetch>) => fetch(...a));
  let used = 0;
  const fetchFn = (async (input: any, init?: any) => {
    if (used >= limit) throw new BudgetExceeded();
    used++;
    return base(input, init);
  }) as typeof fetch;
  const perItem = env.EXTRACTOR === 'claude' && !deps.extractor ? 2 : 1;
  const r: CollectResult = { fetched: 0, candidates: 0, created: 0, excluded: 0, failed: 0 };

  for (const s of await listDueSources(env.DB, MAX_SOURCES)) {
    if (used >= limit) break;
    try {
      const res = await fetchFn(s.rss_url);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const items = parseRss(await res.text());
      for (const it of items) {
        const keep = looksLikeEvent(it.title, it.summary);
        const id = await insertNewsItem(env.DB, {
          source_id: s.id, url: it.url, title: it.title, published_at: it.published_at,
          state: keep ? 'new' : 'excluded', reason: keep ? null : '키워드 없음',
        });
        if (id === null) continue;
        if (keep) r.candidates++;
        else r.excluded++;
      }
      r.fetched++;
      await recordFetch(env.DB, s.id, null);
    } catch (e) {
      await recordFetch(env.DB, s.id, e instanceof BudgetExceeded ? '호출 한도 초과' : String((e as Error)?.message ?? e).slice(0, 200));
    }
  }

  let extractor: Extractor;
  try {
    extractor = deps.extractor ?? makeExtractor(env, fetchFn);
  } catch {
    return r; // misconfigured extractor: RSS ingestion done, items stay 'new'
  }
  for (const item of await listOldestNew(env.DB, MAX_EXTRACTIONS)) {
    if (used + perItem > limit) break;
    try {
      const res = await fetchFn(item.url);
      if (!res.ok) throw new Error('기사 가져오기 실패');
      const text = await articleText(await res.text());
      const x = await extractor.extract({ title: item.title ?? '', text, published_at: item.published_at, today });
      if (!x.is_event) {
        await setItemState(env.DB, item.id, 'excluded', REASONS.has(x.reason) ? x.reason : '행사 아님');
        r.excluded++;
        continue;
      }
      await insertEvent(env.DB, {
        source: 'news', status: 'pending', news_item_id: item.id,
        title: x.title, start_date: x.start_date, end_date: x.end_date, weekdays: x.weekdays,
        time_text: x.time_text, place_name: x.place_name, address: x.address,
        region: x.region ?? classifyRegion(x.address) ?? DEFAULT_REGION,
        category: x.category, fee_text: x.fee_text, description: x.summary || null,
        link_url: item.url, submitter_contact: null,
      });
      await setItemState(env.DB, item.id, 'converted');
      r.created++;
    } catch (e) {
      if (e instanceof BudgetExceeded) break;
      // Fixed text only: never persist anything derived from the article body.
      await setItemState(env.DB, item.id, 'failed', '처리 중 오류');
      r.failed++;
    }
  }
  return r;
}
