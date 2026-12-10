import { env } from 'cloudflare:workers';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { app } from '../src/index';
import { insertEvent } from '../src/db/events';

const NOW = { 'x-test-now': '2026-12-15T03:00:00Z' };

function mockTurnstile(success: boolean) {
  return vi.spyOn(globalThis, 'fetch').mockImplementation(async () =>
    new Response(JSON.stringify({ success }), { headers: { 'content-type': 'application/json' } }));
}

function formOf(over: Record<string, string | File | string[]> = {}) {
  const f = new FormData();
  const vals: Record<string, string | File | string[]> = {
    title: '제보행사', start_date: '2026-12-20', end_date: '2026-12-21',
    region: '제주시 동지역', category: '마켓', 'cf-turnstile-response': 'tok', ...over,
  };
  for (const [k, v] of Object.entries(vals)) {
    if (Array.isArray(v)) v.forEach((x) => f.append(k, x));
    else f.append(k, v);
  }
  return f;
}
const post = (f: FormData) => app.request('/submit', { method: 'POST', body: f, headers: NOW }, env);
const count = async () => (await env.DB.prepare('SELECT COUNT(*) n FROM events').first<{ n: number }>())!.n;

beforeEach(async () => { await env.DB.prepare('DELETE FROM events').run(); });
afterEach(() => vi.restoreAllMocks());

describe('submit', () => {
  it('GET form shows turnstile and contact help', async () => {
    const html = await (await app.request('/submit', {}, env)).text();
    expect(html).toContain('cf-turnstile');
    expect(html).toContain('연락처는 운영자만 볼 수 있어요.');
  });

  it('valid post -> 303, pending row, hidden from list, done page', async () => {
    mockTurnstile(true);
    const res = await post(formOf({ weekdays: ['0', '6'] }));
    expect(res.status).toBe(303);
    expect(res.headers.get('location')).toBe('/submit/done');
    const row = await env.DB.prepare('SELECT * FROM events').first<any>();
    expect(row.status).toBe('pending');
    expect(row.source).toBe('submission');
    expect(row.weekdays).toBe('0,6');
    const list = await (await app.request('/', { headers: NOW }, env)).text();
    expect(list).not.toContain('제보행사');
    const done = await (await app.request('/submit/done', {}, env)).text();
    expect(done).toContain('제보 감사합니다! 검토 후 게시됩니다.');
  });

  it('failed turnstile -> 400, title preserved, no row', async () => {
    mockTurnstile(false);
    const res = await post(formOf({ title: '보존제목' }));
    expect(res.status).toBe(400);
    const html = await res.text();
    expect(html).toContain('스팸 방지 확인에 실패했어요. 다시 시도해 주세요.');
    expect(html).toContain('보존제목');
    expect(await count()).toBe(0);
  });

  it('missing token fails without calling siteverify', async () => {
    const spy = mockTurnstile(true);
    const f = formOf(); f.delete('cf-turnstile-response');
    expect((await post(f)).status).toBe(400);
    expect(spy).not.toHaveBeenCalled();
  });

  it('validation error -> 400 with message and preserved values', async () => {
    mockTurnstile(true);
    const res = await post(formOf({ title: '', place_name: '보존장소' }));
    expect(res.status).toBe(400);
    const html = await res.text();
    expect(html).toContain('행사명을 입력해 주세요.');
    expect(html).toContain('보존장소');
    expect(await count()).toBe(0);
  });

  it('6MB image rejected, gif rejected', async () => {
    mockTurnstile(true);
    const big = new File([new Uint8Array(6 * 1024 * 1024)], 'a.jpg', { type: 'image/jpeg' });
    const r1 = await post(formOf({ image: big }));
    expect(r1.status).toBe(400);
    expect(await r1.text()).toContain('사진은 5MB 이하만 올릴 수 있어요.');
    const gif = new File([new Uint8Array(10)], 'a.gif', { type: 'image/gif' });
    const r2 = await post(formOf({ image: gif }));
    expect(r2.status).toBe(400);
    expect(await r2.text()).toContain('JPG, PNG, WebP 사진만 올릴 수 있어요.');
    expect(await count()).toBe(0);
  });

  it('uploaded image is retrievable with content type', async () => {
    mockTurnstile(true);
    const png = new File([new Uint8Array([1, 2, 3, 4])], 'a.png', { type: 'image/png' });
    expect((await post(formOf({ image: png }))).status).toBe(303);
    const row = await env.DB.prepare('SELECT image_url FROM events').first<any>();
    expect(row.image_url).toMatch(/^\/img\/[0-9a-f-]{36}$/);
    const res = await app.request(row.image_url, {}, env);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('image/png');
    expect(res.headers.get('cache-control')).toBe('public, max-age=31536000, immutable');
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(new Uint8Array([1, 2, 3, 4]));
  });

  it('GET /img rejects bad keys and unknown ids', async () => {
    expect((await app.request('/img/..%2Fx', {}, env)).status).toBe(404);
    expect((await app.request('/img/00000000-0000-4000-8000-000000000000', {}, env)).status).toBe(404);
  });
});

describe('safeUrl', () => {
  it('detail page drops javascript: link_url', async () => {
    const id = await insertEvent(env.DB, {
      title: 'x', start_date: '2026-12-01', end_date: '2026-12-31', weekdays: null, time_text: null,
      place_name: null, address: null, region: '제주시 동지역', category: '기타', fee_text: null,
      description: null, link_url: 'javascript:alert(1)', submitter_contact: null,
      source: 'admin', status: 'approved',
    });
    const html = await (await app.request(`/events/${id}`, { headers: NOW }, env)).text();
    expect(html).not.toContain('javascript:');
  });
});
