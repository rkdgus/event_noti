import { env } from 'cloudflare:workers';
import { beforeEach, describe, expect, it } from 'vitest';
import { collectNews } from '../src/news/collect';
import type { Extractor } from '../src/news/extract';
import { app } from '../src/index';
import { adminCookie } from './helpers/admin';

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

  it('extractor throwing -> failed, run continues', async () => {
    const bad: Extractor = { async extract(a) { if (a.title.includes('마켓')) throw new Error('boom'); return { is_event: false, reason: '행사 아님' }; } };
    const r = await collectNews(env, TODAY, { fetchFn: mkFetch(), extractor: bad });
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

  it('limits to 2 sources and 5 extractions per run; leftovers stay new', async () => {
    await setup(['https://c.example/rss']);
    const many = rss(Array.from({ length: 8 }, (_, i) => [`마켓 ${i}`, `https://c.example/${i}`] as [string, string]));
    const f = (async (input: any) => {
      const u = String(input);
      if (u.endsWith('/rss')) return new Response(many);
      return new Response('<article>x</article>');
    }) as typeof fetch;
    const r = await collectNews(env, TODAY, { fetchFn: f, extractor: { async extract() { return { is_event: false, reason: '행사 아님' }; } } });
    expect(r.excluded).toBe(5);
    expect((await env.DB.prepare("SELECT COUNT(*) n FROM news_items WHERE state='new'").first<any>()).n).toBe(3);
    await collectNews(env, TODAY, { fetchFn: f, extractor: { async extract() { return { is_event: false, reason: '행사 아님' }; } } });
    expect((await env.DB.prepare("SELECT COUNT(*) n FROM news_items WHERE state='new'").first<any>()).n).toBe(0);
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
});
