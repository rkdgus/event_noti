import { env } from 'cloudflare:workers';
import { beforeEach, describe, expect, it } from 'vitest';
import { collectNews } from '../src/news/collect';
import type { Extractor } from '../src/news/extract';
import { app } from '../src/index';
import { adminCookie } from './helpers/admin';
import { countingDb } from './helpers/count-db';

const TODAY = '2026-12-10';
const BODY = '비밀본문SECRETBODY';
const rss = (items: [string, string][]) =>
  `<?xml version="1.0"?><rss version="2.0"><channel>${items
    .map(([t, u]) => `<item><title>${t}</title><link>${u}</link><pubDate>Wed, 09 Dec 2026 09:00:00 +0900</pubDate></item>`)
    .join('')}</channel></rss>`;

const okEvent = {
  is_event: true as const, title: '애월 마켓', start_date: '2026-12-12', end_date: '2026-12-13', weekdays: null,
  time_text: null, place_name: null, address: '제주시 애월읍 1', region: null, category: '마켓' as const,
  fee_text: null, summary: '애월에서 마켓이 열린다.',
};

function mkFetch(calls: string[] = []): typeof fetch {
  return (async (input: any) => {
    const url = String(input);
    calls.push(url);
    if (url === 'https://a.example/rss') return new Response(rss([['애월 마켓 열린다', 'https://a.example/1'], ['의회 예산', 'https://a.example/2'], ['연극 공연 소식', 'https://a.example/3']]));
    if (url === 'https://b.example/rss') return new Response('err', { status: 500 });
    if (url.startsWith('https://a.example/')) return new Response(`<article>${BODY}</article>`);
    throw new Error('unexpected ' + url);
  }) as typeof fetch;
}
const extractor: Extractor = {
  async extract(a) {
    if (a.title.includes('연극')) return { is_event: false, reason: '행사 아님' };
    return okEvent;
  },
};

async function setup(urls: string[]) {
  await env.DB.prepare('DELETE FROM events').run();
  await env.DB.prepare('DELETE FROM news_items').run();
  await env.DB.prepare('DELETE FROM news_sources').run();
  for (const u of urls) await env.DB.prepare('INSERT INTO news_sources (name, rss_url) VALUES (?, ?)').bind(u, u).run();
}

describe('collectNews', () => {
  beforeEach(() => setup(['https://a.example/rss', 'https://b.example/rss']));

  it('end to end', async () => {
    const r = await collectNews(env, TODAY, { fetchFn: mkFetch(), extractor });
    expect(r).toMatchObject({ fetched: 1, candidates: 2, created: 1, excluded: 2, failed: 0 });
    const e = await env.DB.prepare("SELECT * FROM events WHERE source='news'").all<any>();
    expect(e.results).toHaveLength(1);
    expect(e.results[0]).toMatchObject({ status: 'pending', link_url: 'https://a.example/1', description: '애월에서 마켓이 열린다.', region: '제주시 서부(애월·한림·한경·추자)' });
    expect(e.results[0].news_item_id).toBeTruthy();
    const items = (await env.DB.prepare('SELECT * FROM news_items ORDER BY id').all<any>()).results;
    expect(items.map((i) => i.state)).toEqual(['converted', 'excluded', 'excluded']);
    expect(items[1].reason).toBe('키워드 없음');
    expect(JSON.stringify(items) + JSON.stringify(e.results)).not.toContain('SECRETBODY');
    const src = await env.DB.prepare('SELECT * FROM news_sources ORDER BY id').all<any>();
    expect(src.results[0].last_error).toBeNull();
    expect(src.results[1].last_error).toBeTruthy();
    expect(src.results[1].last_fetched_at).toBeTruthy();
  });

  it('re-run creates no duplicates', async () => {
    await collectNews(env, TODAY, { fetchFn: mkFetch(), extractor });
    const r = await collectNews(env, TODAY, { fetchFn: mkFetch(), extractor });
    expect(r.created).toBe(0);
    expect((await env.DB.prepare('SELECT COUNT(*) n FROM events').first<any>()).n).toBe(1);
  });

  it('extractor throwing (AI error) -> item stays new, run stops', async () => {
    let calls = 0;
    const bad: Extractor = { async extract() { calls++; throw new Error('AI daily limit'); } };
    const r = await collectNews(env, TODAY, { fetchFn: mkFetch(), extractor: bad });
    expect(r.failed).toBe(0);
    expect(calls).toBe(1);
    expect((await env.DB.prepare("SELECT COUNT(*) n FROM news_items WHERE state='new'").first<any>()).n).toBe(2);
    expect((await env.DB.prepare("SELECT COUNT(*) n FROM news_items WHERE state='failed'").first<any>()).n).toBe(0);
  });

  it('article fetch error -> failed with fixed reason, run continues', async () => {
    const f = (async (input: any) => {
      const u = String(input);
      if (u === 'https://a.example/1') return new Response('x', { status: 503 });
      return mkFetch()(input);
    }) as typeof fetch;
    const r = await collectNews(env, TODAY, { fetchFn: f, extractor });
    expect(r.failed).toBe(1);
    const i = await env.DB.prepare("SELECT state, reason FROM news_items WHERE url='https://a.example/1'").first<any>();
    expect(i.state).toBe('failed');
    expect(i.reason).not.toContain('SECRETBODY');
    const j = await env.DB.prepare("SELECT state FROM news_items WHERE url='https://a.example/3'").first<any>();
    expect(j.state).toBe('excluded');
  });

  it('past event is excluded; AI date without end converts', async () => {
    const past: Extractor = { async extract() { return { is_event: false, reason: '이미 끝난 행사' }; } };
    await collectNews(env, TODAY, { fetchFn: mkFetch(), extractor: past });
    const i = await env.DB.prepare("SELECT reason FROM news_items WHERE url='https://a.example/1'").first<any>();
    expect(i.reason).toBe('이미 끝난 행사');
  });

  it('limits to 2 sources and 6 extractions per run; leftovers stay new', async () => {
    await setup(['https://c.example/rss']);
    const many = rss(Array.from({ length: 8 }, (_, i) => [`마켓 ${i}`, `https://c.example/${i}`] as [string, string]));
    const f = (async (input: any) => {
      const u = String(input);
      if (u.endsWith('/rss')) return new Response(many);
      return new Response('<article>x</article>');
    }) as typeof fetch;
    const r = await collectNews(env, TODAY, { fetchFn: f, extractor: { async extract() { return { is_event: false, reason: '행사 아님' }; } } });
    expect(r.excluded).toBe(6);
    expect((await env.DB.prepare("SELECT COUNT(*) n FROM news_items WHERE state='new'").first<any>()).n).toBe(2);
    await collectNews(env, TODAY, { fetchFn: f, extractor: { async extract() { return { is_event: false, reason: '행사 아님' }; } } });
    expect((await env.DB.prepare("SELECT COUNT(*) n FROM news_items WHERE state='new'").first<any>()).n).toBe(0);
  });

  it('6 extractions use 8 fetches and stay within the default budgets', async () => {
    await setup(['https://c.example/rss']);
    const many = rss(Array.from({ length: 10 }, (_, i) => [`마켓 ${i}`, `https://c.example/${i}`] as [string, string]));
    let n = 0;
    const f = (async (input: any) => { n++; return String(input).endsWith('/rss') ? new Response(many) : new Response('<article>x</article>'); }) as typeof fetch;
    const c = countingDb(env.DB);
    await collectNews({ ...env, DB: c.db }, TODAY, { fetchFn: f, extractor });
    expect(n).toBe(7);
    expect(c.count()).toBeLessThanOrEqual(40);
  });

  it('stops when fetch budget is exhausted', async () => {
    await setup(['https://c.example/rss']);
    let n = 0;
    const many = rss(Array.from({ length: 5 }, (_, i) => [`마켓 ${i}`, `https://c.example/${i}`] as [string, string]));
    const f = (async (input: any) => { n++; return String(input).endsWith('/rss') ? new Response(many) : new Response('<article>x</article>'); }) as typeof fetch;
    const r = await collectNews(env, TODAY, { fetchFn: f, extractor, maxFetches: 3 });
    expect(n).toBeLessThanOrEqual(3);
    expect(r.created + r.excluded).toBeLessThanOrEqual(2);
    expect((await env.DB.prepare("SELECT COUNT(*) n FROM news_items WHERE state='new'").first<any>()).n).toBeGreaterThanOrEqual(3);
  });
});

const rssDated = (items: [string, string, string][]) =>
  `<?xml version="1.0"?><rss version="2.0"><channel>${items
    .map(([t, u, d]) => `<item><title>${t}</title><link>${u}</link><pubDate>${d}</pubDate></item>`)
    .join('')}</channel></rss>`;
const noEvent: Extractor = { async extract() { return { is_event: false, reason: '행사 아님' }; } };

describe('collectNews D1 budget (free plan: 50 queries/invocation)', () => {
  const big = (host: string, n: number) =>
    rssDated(Array.from({ length: n }, (_, i) => [`마켓 ${i}`, `https://${host}/${i}`, new Date(Date.UTC(2026, 11, 9, 0, i)).toUTCString()] as [string, string, string]));
  const bigFetch = (async (input: any) => {
    const u = new URL(String(input));
    if (u.pathname === '/rss') return new Response(big(u.host, 80));
    return new Response('<article>x</article>');
  }) as typeof fetch;

  it('80-item feeds x2: caps 30 newest per feed and stays within 40 D1 queries', async () => {
    await setup(['https://c.example/rss', 'https://d.example/rss']);
    const c = countingDb(env.DB);
    const r = await collectNews({ ...env, DB: c.db }, TODAY, { fetchFn: bigFetch, extractor: noEvent });
    expect(c.count()).toBeLessThanOrEqual(40);
    expect(r.fetched).toBe(2);
    expect((await env.DB.prepare('SELECT COUNT(*) n FROM news_items').first<any>()).n).toBe(60);
    // newest 30 kept (items 50..79)
    expect(await env.DB.prepare("SELECT 1 FROM news_items WHERE url='https://c.example/79'").first()).toBeTruthy();
    expect(await env.DB.prepare("SELECT 1 FROM news_items WHERE url='https://c.example/49'").first()).toBeNull();
    const src = (await env.DB.prepare('SELECT * FROM news_sources ORDER BY id').all<any>()).results;
    expect(src.every((s) => s.last_fetched_at && s.last_error === null)).toBe(true);
    // re-run: dedupe via one SELECT, nothing re-inserted, still within budget
    c.reset();
    const r2 = await collectNews({ ...env, DB: c.db }, TODAY, { fetchFn: bigFetch, extractor: noEvent });
    expect(c.count()).toBeLessThanOrEqual(40);
    expect(r2.candidates + r2.excluded - 6).toBe(0); // only the 6 extractions this run
  });

  it('stops gracefully when the D1 budget is exhausted', async () => {
    await setup(['https://c.example/rss', 'https://d.example/rss']);
    const c = countingDb(env.DB);
    await expect(collectNews({ ...env, DB: c.db }, TODAY, { fetchFn: bigFetch, extractor: noEvent, maxDbQueries: 5 })).resolves.toBeTruthy();
    expect(c.count()).toBeLessThanOrEqual(5);
  });

  it('recordFetch failure does not abort the run', async () => {
    await setup(['https://a.example/rss', 'https://b.example/rss']);
    const c = countingDb(env.DB, { failOn: /UPDATE news_sources/ });
    const r = await collectNews({ ...env, DB: c.db }, TODAY, { fetchFn: mkFetch(), extractor });
    expect(r.created).toBe(1);
  });
});

describe('collectNews ordering, staleness, timeouts', () => {
  it('processes newest items first', async () => {
    await setup(['https://c.example/rss']);
    const xml = rssDated([
      ['마켓 old', 'https://c.example/old', 'Tue, 08 Dec 2026 01:00:00 +0900'],
      ['마켓 mid', 'https://c.example/mid', 'Wed, 09 Dec 2026 01:00:00 +0900'],
      ['마켓 new', 'https://c.example/new', 'Thu, 10 Dec 2026 01:00:00 +0900'],
      ['마켓 mid2', 'https://c.example/mid2', 'Wed, 09 Dec 2026 05:00:00 +0900'],
    ]);
    const seen: string[] = [];
    const f = (async (input: any) => String(input).endsWith('/rss') ? new Response(xml) : new Response('<article>x</article>')) as typeof fetch;
    await collectNews(env, TODAY, { fetchFn: f, extractor: { async extract(a) { seen.push(a.title); return { is_event: false, reason: '행사 아님' }; } } });
    expect(seen).toEqual(['마켓 new', '마켓 mid2', '마켓 mid', '마켓 old']); // all four fit in the 6-extraction cap, newest first
  });

  it("auto-excludes 'new' items older than 3 days as 오래된 기사", async () => {
    await setup(['https://c.example/rss']);
    const s = await env.DB.prepare('SELECT id FROM news_sources').first<any>();
    await env.DB.prepare("INSERT INTO news_items (source_id, url, title, published_at, state) VALUES (?, 'https://c.example/stale', '마켓 stale', '2026-12-05T00:00:00.000Z', 'new')").bind(s.id).run();
    await env.DB.prepare("INSERT INTO news_items (source_id, url, title, published_at, state) VALUES (?, 'https://c.example/fresh', '마켓 fresh', '2026-12-08T00:00:00.000Z', 'new')").bind(s.id).run();
    const f = (async (input: any) => String(input).endsWith('/rss') ? new Response(rss([])) : new Response('<article>x</article>')) as typeof fetch;
    const seen: string[] = [];
    await collectNews(env, TODAY, { fetchFn: f, extractor: { async extract(a) { seen.push(a.title); return { is_event: false, reason: '행사 아님' }; } } });
    expect(seen).toEqual(['마켓 fresh']);
    const st = await env.DB.prepare("SELECT state, reason FROM news_items WHERE url='https://c.example/stale'").first<any>();
    expect(st).toEqual({ state: 'excluded', reason: '오래된 기사' });
  });

  it('passes a timeout signal to RSS and article fetches; a timeout fails only that article', async () => {
    await setup(['https://a.example/rss']);
    const signals: unknown[] = [];
    const f = (async (input: any, init?: RequestInit) => {
      signals.push(init?.signal);
      if (String(input) === 'https://a.example/1') throw new DOMException('timed out', 'TimeoutError');
      return mkFetch()(input);
    }) as typeof fetch;
    const r = await collectNews(env, TODAY, { fetchFn: f, extractor });
    expect(signals.length).toBeGreaterThan(1);
    expect(signals.every((s) => s instanceof AbortSignal)).toBe(true);
    expect(r.failed).toBe(1);
    expect((await env.DB.prepare("SELECT state FROM news_items WHERE url='https://a.example/1'").first<any>()).state).toBe('failed');
  });

  it('RSS timeout is recorded as a source error', async () => {
    await setup(['https://a.example/rss']);
    const f = (async () => { throw new DOMException('timed out', 'TimeoutError'); }) as typeof fetch;
    await collectNews(env, TODAY, { fetchFn: f, extractor });
    const src = await env.DB.prepare('SELECT * FROM news_sources').first<any>();
    expect(src.last_error).toBeTruthy();
  });
});

describe('collectNews hardening', () => {
  it('stores fixed reason, not AI free text', async () => {
    await setup(['https://a.example/rss']);
    const custom: Extractor = { async extract() { return { is_event: false, reason: 'SECRETBODY '.repeat(50) }; } };
    await collectNews(env, TODAY, { fetchFn: mkFetch(), extractor: custom });
    const i = await env.DB.prepare("SELECT reason FROM news_items WHERE url='https://a.example/1'").first<any>();
    expect(i.reason).toBe('행사 아님');
  });
  it('still ingests RSS when claude extractor has no key', async () => {
    await setup(['https://a.example/rss']);
    const r = await collectNews({ ...env, EXTRACTOR: 'claude', ANTHROPIC_API_KEY: undefined } as any, TODAY, { fetchFn: mkFetch() });
    expect(r.candidates).toBe(2);
    expect((await env.DB.prepare("SELECT COUNT(*) n FROM news_items WHERE state='new'").first<any>()).n).toBe(2);
  });
});

describe('POST /admin/news/run', () => {
  it('requires admin', async () => {
    const r = await app.request('/admin/news/run', { method: 'POST', headers: { origin: 'http://localhost' } }, env);
    expect(r.status).not.toBe(200);
  });
});

describe('POST /admin/news/run (authed)', () => {
  it('returns JSON result', async () => {
    await setup([]);
    const r = await app.request('/admin/news/run', { method: 'POST', headers: { origin: 'http://localhost', cookie: await adminCookie(env), 'x-test-now': '2026-12-15T03:00:00Z' } }, env);
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ fetched: 0, candidates: 0, created: 0, excluded: 0, failed: 0 });
  });
  it('manual run processes at most 2 items (rest left for the hourly cron)', async () => {
    await setup([]);
    const db = env.DB;
    for (let i = 0; i < 5; i++) {
      await db.prepare("INSERT INTO news_items (source_id, url, title, published_at, state) VALUES (NULL, ?, ?, '2026-12-15', 'new')")
        .bind(`https://m.example/${i}`, `마켓 ${i}`).run();
    }
    const r = await app.request('/admin/news/run', { method: 'POST', headers: { origin: 'http://localhost', cookie: await adminCookie(env), 'x-test-now': '2026-12-15T03:00:00Z' } }, env);
    expect(r.status).toBe(200);
    expect((await db.prepare("SELECT COUNT(*) n FROM news_items WHERE state='new'").first<any>()).n).toBe(3);
  });
});

describe('POST /admin/news/run (browser)', () => {
  it('renders an HTML result page when Accept: text/html', async () => {
    await setup([]);
    const r = await app.request('/admin/news/run', { method: 'POST', headers: { origin: 'http://localhost', accept: 'text/html', cookie: await adminCookie(env), 'x-test-now': '2026-12-15T03:00:00Z' } }, env);
    expect(r.status).toBe(200);
    expect(r.headers.get('content-type')).toContain('text/html');
    expect(await r.text()).toContain('기사 수집 결과');
  });
  it('dashboard has run buttons', async () => {
    const r = await app.request('/admin', { headers: { cookie: await adminCookie(env) } }, env);
    const t = await r.text();
    expect(t).toContain('action="/admin/news/run"');
    expect(t).toContain('action="/admin/tourapi/run"');
  });
});

describe('automatic duplicate filtering', () => {
  it('sameEventTitle matches year/회차 variants but not different events', async () => {
    const { sameEventTitle } = await import('../src/db/events');
    expect(sameEventTitle('제15회 직업계고 취업 도전 수기 공모전', '2026학년도 제15회 직업계고 취업 도전 수기 공모전')).toBe(true);
    expect(sameEventTitle('2026 제주국제마라톤', '제주국제마라톤 대회')).toBe(true);
    expect(sameEventTitle('애월 마켓', '애월 플리마켓')).toBe(false);
    expect(sameEventTitle('제주 트레일 러닝', '제주 오픈워터 수영대회')).toBe(false);
  });

  it('second article about the same event is excluded as 중복, no extra draft', async () => {
    await setup(['https://a.example/rss']);
    const f = (async (input: any) => {
      const u = String(input);
      if (u.endsWith('/rss')) return new Response(rss([['애월 마켓 열린다', 'https://a.example/1'], ['애월 마켓 개최', 'https://a.example/9']]));
      return new Response('<article>x</article>');
    }) as typeof fetch;
    const r = await collectNews(env, TODAY, { fetchFn: f, extractor: { async extract() { return okEvent; } } });
    expect(r.created).toBe(1);
    expect(r.excluded).toBe(1);
    expect((await env.DB.prepare("SELECT COUNT(*) n FROM events").first<any>()).n).toBe(1);
    expect((await env.DB.prepare("SELECT reason FROM news_items WHERE state='excluded'").first<any>()).reason).toBe('중복');
  });

  it('a draft the admin already rejected is not proposed again', async () => {
    await setup(['https://a.example/rss']);
    await env.DB.prepare("INSERT INTO events (source, status, title, start_date, end_date, region, category) VALUES ('admin','rejected','애월 마켓','2026-12-12','2026-12-13','제주시 서부','마켓')").run();
    const r = await collectNews(env, TODAY, { fetchFn: mkFetch(), extractor });
    expect(r.created).toBe(0);
  });
});
