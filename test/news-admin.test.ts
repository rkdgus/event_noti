import { env } from 'cloudflare:workers';
import { beforeEach, describe, expect, it } from 'vitest';
import { app } from '../src/index';
import { adminCookie } from './helpers/admin';
import { insertNewsItem, listSources } from '../src/db/news';

const NOW = { 'x-test-now': '2026-12-15T03:00:00Z' };
async function req(path: string, form?: Record<string, string>) {
  const headers: Record<string, string> = { ...NOW, cookie: await adminCookie(env) };
  let body: FormData | undefined;
  if (form) {
    headers.origin = 'http://localhost';
    body = new FormData();
    for (const [k, v] of Object.entries(form)) body.append(k, v);
  }
  return app.request(path, { method: form ? 'POST' : 'GET', body, headers }, env);
}

beforeEach(async () => {
  await env.DB.prepare('DELETE FROM events').run();
  await env.DB.prepare('DELETE FROM news_items').run();
});

describe('news admin', () => {
  it('lists seeded sources', async () => {
    const html = await (await req('/admin/news')).text();
    expect(html).toContain('제주일보');
  });
  it('adds a source, rejects dup and bad input', async () => {
    let r = await req('/admin/news/sources', { name: '테스트신문', rss_url: 'https://t.example/rss.xml' });
    expect(r.status).toBe(303);
    r = await req('/admin/news/sources', { name: '테스트신문2', rss_url: 'https://t.example/rss.xml' });
    expect(r.status).toBe(400);
    expect(await r.text()).toContain('이미 등록된');
    r = await req('/admin/news/sources', { name: '', rss_url: 'https://x.example/r' });
    expect(r.status).toBe(400);
    r = await req('/admin/news/sources', { name: 'x', rss_url: 'javascript:alert(1)' });
    expect(r.status).toBe(400);
  });
  it('toggles a source', async () => {
    const s = (await listSources(env.DB))[0];
    const r = await req(`/admin/news/sources/${s.id}/toggle`, {});
    expect(r.status).toBe(303);
    const after = (await listSources(env.DB)).find((x) => x.id === s.id)!;
    expect(after.enabled).toBe(s.enabled ? 0 : 1);
  });
  it('converts an item to a pending news event', async () => {
    const s = (await listSources(env.DB))[0];
    const id = (await insertNewsItem(env.DB, {
      source_id: s.id, url: 'https://news.example/z', title: '제목 <b>', published_at: null, state: 'excluded', reason: '날짜 없음',
    }))!;
    expect(await insertNewsItem(env.DB, { source_id: s.id, url: 'https://news.example/z', title: 'x', published_at: null, state: 'new' })).toBeNull();
    const r = await req(`/admin/news/items/${id}/convert`, {});
    expect(r.status).toBe(303);
    const ev = await env.DB.prepare('SELECT * FROM events WHERE news_item_id=?').bind(id).first<any>();
    expect(r.headers.get('location')).toBe(`/admin/events/${ev.id}/edit`);
    expect(ev).toMatchObject({ source: 'news', status: 'pending', title: '제목 <b>', link_url: 'https://news.example/z', start_date: '2026-12-15', end_date: '2026-12-15', category: '기타' });
    const it = await env.DB.prepare('SELECT state FROM news_items WHERE id=?').bind(id).first<any>();
    expect(it.state).toBe('converted');
    const page = await (await req('/admin/news')).text();
    expect(page).toContain('제목 &lt;b&gt;');
    expect(page).toContain('사유: 날짜 없음');
  });
});
