import { env } from 'cloudflare:workers';
import { beforeEach, describe, expect, it } from 'vitest';
import { app } from '../src/index';
import { getById, insertEvent } from '../src/db/events';
import type { EventInput } from '../src/domain/validate';
import { adminCookie } from './helpers/admin';
import { countingDb } from './helpers/count-db';

const NOW = { 'x-test-now': '2026-12-15T03:00:00Z' };
const base: EventInput = {
  title: '행사', start_date: '2026-12-20', end_date: '2026-12-21', weekdays: null,
  time_text: null, place_name: null, address: null, region: '제주시 동지역', category: '기타',
  fee_text: null, description: null, link_url: null, submitter_contact: null,
};
const ins = (o: Partial<EventInput> & { source?: any; status?: any } = {}) =>
  insertEvent(env.DB, { ...base, source: 'submission', status: 'pending', ...o });

async function req(path: string, init: { method?: string; form?: Record<string, string | string[]> } = {}) {
  const headers: Record<string, string> = { ...NOW, cookie: await adminCookie(env) };
  let body: FormData | undefined;
  if (init.form) {
    headers.origin = 'http://localhost';
    body = new FormData();
    for (const [k, v] of Object.entries(init.form)) (Array.isArray(v) ? v : [v]).forEach((x) => body!.append(k, x));
  }
  return app.request(path, { method: init.method ?? (body ? 'POST' : 'GET'), body, headers }, env);
}
const text = async (path: string) => (await req(path)).text();
const publicHtml = async () => (await app.request('/', { headers: NOW }, env)).text();

beforeEach(async () => { await env.DB.prepare('DELETE FROM events').run(); });

describe('admin dashboard & pending', () => {
  it('dashboard shows pending count', async () => {
    await ins(); await ins({ title: '둘' });
    expect(await text('/admin')).toContain('승인 대기 2건');
  });

  it('pending list shows contact, source, news link, duplicate hint', async () => {
    await ins({ title: '한라 봄 축제', submitter_contact: 'kim@example.com' });
    await ins({
      title: '제2회 한라 봄 축제', source: 'news', link_url: 'https://news.example/a1',
    });
    await ins({ title: '한라 봄 축제 공식', source: 'tourapi', status: 'approved' });
    const html = await text('/admin/pending');
    expect(html).toContain('kim@example.com');
    expect(html).toContain('제보');
    expect(html).toContain('기사');
    expect(html).toContain('원문 기사');
    expect(html).toContain('href="https://news.example/a1"');
    expect(html).toMatch(/중복 가능성: <a[^>]*>한라 봄 축제 공식<\/a>/);
  });

  it('news item with unsafe link renders no href', async () => {
    await ins({ source: 'news', link_url: 'javascript:alert(1)' });
    expect(await text('/admin/pending')).not.toContain('javascript:');
  });
});

describe('admin status actions', () => {
  it('approve shows on home; reject stays hidden', async () => {
    const a = await ins({ title: '승인될행사' });
    const r = await ins({ title: '거절될행사' });
    expect((await req(`/admin/events/${a}/status`, { form: { status: 'approved' } })).status).toBe(303);
    await req(`/admin/events/${r}/status`, { form: { status: 'rejected' } });
    const html = await publicHtml();
    expect(html).toContain('승인될행사');
    expect(html).not.toContain('거절될행사');
  });

  it('rejects bad status, missing id, non-integer id', async () => {
    const a = await ins();
    expect((await req(`/admin/events/${a}/status`, { form: { status: 'pending' } })).status).toBe(400);
    expect((await req(`/admin/events/${a}/status`, { form: { status: 'bogus' } })).status).toBe(400);
    expect((await req('/admin/events/99999/status', { form: { status: 'approved' } })).status).toBe(404);
    expect((await req('/admin/events/abc/status', { form: { status: 'approved' } })).status).toBe(404);
    expect((await req('/admin/events/abc/edit')).status).toBe(404);
  });

  it('hide / restore toggles public visibility; removed badge shown', async () => {
    const id = await ins({ title: '투어행사', source: 'tourapi', status: 'approved' });
    expect(await publicHtml()).toContain('투어행사');
    await req(`/admin/events/${id}/status`, { form: { status: 'hidden' } });
    expect(await publicHtml()).not.toContain('투어행사');
    await req(`/admin/events/${id}/status`, { form: { status: 'approved' } });
    await env.DB.prepare('UPDATE events SET source_removed = 1 WHERE id = ?').bind(id).run();
    expect(await publicHtml()).not.toContain('투어행사');
    expect(await text('/admin/events?removed=1')).toContain('출처에서 사라짐');
    expect((await req(`/admin/events/${id}/restore`, { form: {} })).status).toBe(303);
    expect(await publicHtml()).toContain('투어행사');
  });

  it('delete removes row', async () => {
    const id = await ins();
    expect((await req(`/admin/events/${id}/delete`, { form: {} })).status).toBe(303);
    expect(await getById(env.DB, id)).toBeNull();
  });
});

describe('admin create / edit', () => {
  const form = (o: Record<string, string | string[]> = {}) => ({
    title: '새행사', start_date: '2026-12-20', end_date: '2026-12-22',
    region: '제주시 동지역', category: '마켓', ...o,
  });

  it('create -> source admin, approved', async () => {
    const r = await req('/admin/events', { form: form({ weekdays: ['6'] }) });
    expect(r.status).toBe(303);
    const row = await env.DB.prepare("SELECT * FROM events WHERE title='새행사'").first<any>();
    expect(row.source).toBe('admin');
    expect(row.status).toBe('approved');
    expect(row.weekdays).toBe('6');
  });

  it('create with invalid data -> 400 with error', async () => {
    const r = await req('/admin/events', { form: form({ title: '' }) });
    expect(r.status).toBe(400);
    expect(await r.text()).toContain('행사명을 입력해 주세요.');
  });

  it('editing a tourapi event sets admin_edited=1', async () => {
    const id = await ins({ source: 'tourapi', status: 'approved' });
    const r = await req(`/admin/events/${id}`, { form: form({ title: '수정됨' }) });
    expect(r.status).toBe(303);
    const row = await getById(env.DB, id);
    expect(row!.title).toBe('수정됨');
    expect(row!.admin_edited).toBe(1);
    expect(row!.status).toBe('approved');
  });

  it('edit form prefills weekdays and offers image removal; remove_image clears', async () => {
    const id = await ins({ weekdays: [0, 6] });
    await env.DB.prepare("UPDATE events SET image_url='/img/aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa' WHERE id=?").bind(id).run();
    const html = await text(`/admin/events/${id}/edit`);
    expect(html).toMatch(/name="weekdays"[^>]*value="6"[^>]*checked|value="6"[^>]*checked/);
    expect(html).toContain('사진 삭제');
    await req(`/admin/events/${id}`, { form: form({ remove_image: '1' }) });
    expect((await getById(env.DB, id))!.image_url).toBeNull();
  });

  it('edit without remove_image keeps image', async () => {
    const id = await ins();
    await env.DB.prepare("UPDATE events SET image_url='/img/x' WHERE id=?").bind(id).run();
    await req(`/admin/events/${id}`, { form: form() });
    expect((await getById(env.DB, id))!.image_url).toBe('/img/x');
  });

  it('new form renders', async () => {
    expect(await text('/admin/events/new')).toContain('행사명');
  });

  it('requires auth and CSRF origin', async () => {
    const r = await app.request('/admin/pending', {}, env);
    expect(r.status).toBe(302);
    const bad = await app.request('/admin/events/1/delete', {
      method: 'POST', headers: { cookie: await adminCookie(env), origin: 'http://evil.com' },
    }, env);
    expect(bad.status).toBe(403);
  });
});

describe('final review fixes: admin', () => {
  async function reqDb(db: D1Database, path: string) {
    return app.request(path, { headers: { ...NOW, cookie: await adminCookie(env) } }, { ...env, DB: db });
  }

  it('pending page with 35 rows: 30 shown with total, constant D1 queries, duplicates still found', async () => {
    for (let i = 0; i < 35; i++) await ins({ title: `대기 행사 ${i}번`, start_date: `2026-12-${String(16 + (i % 10)).padStart(2, '0')}`, end_date: '2026-12-28' });
    await ins({ title: '대기 행사 공식', source: 'tourapi', status: 'approved', start_date: '2026-12-16', end_date: '2026-12-30' });
    await ins({ title: '대기 행사 거절', status: 'rejected', start_date: '2026-12-16', end_date: '2026-12-30' });
    const c = countingDb(env.DB);
    const r = await reqDb(c.db, '/admin/pending');
    expect(r.status).toBe(200);
    expect(c.count()).toBeLessThanOrEqual(5);
    const html = await r.text();
    expect(html).toContain('승인 대기 35건 중 30건 표시');
    expect((html.match(/수정 후 승인/g) ?? []).length).toBe(30);
    expect(html).toMatch(/중복 가능성: <a[^>]*>대기 행사 공식<\/a>/);
    expect(html).not.toContain('대기 행사 거절');
  });

  it('pending duplicate hint respects date overlap', async () => {
    await ins({ title: '한라 봄 축제', start_date: '2026-12-20', end_date: '2026-12-21' });
    await ins({ title: '한라 봄 축제 공식', source: 'tourapi', status: 'approved', start_date: '2027-03-01', end_date: '2027-03-02' });
    expect(await text('/admin/pending')).not.toContain('중복 가능성');
  });

  it('pending page shows weekday labels', async () => {
    await ins({ title: '주말장', weekdays: [0, 6] });
    const html = await text('/admin/pending');
    expect(html).toContain('매주 일, 토');
    expect(html).not.toContain('매주 0,6');
  });

  it('tourapi events: no delete button and delete route refuses', async () => {
    const id = await ins({ title: '투어', source: 'tourapi', status: 'approved' });
    const other = await ins({ title: '제보건', status: 'approved' });
    const html = await text('/admin/events');
    expect(html).not.toContain(`/admin/events/${id}/delete`);
    expect(html).toContain(`/admin/events/${other}/delete`);
    const r = await req(`/admin/events/${id}/delete`, { form: {} });
    expect(r.status).toBe(400);
    expect(await r.text()).toContain('자동 수집 행사는 삭제 대신 숨김을 사용해 주세요.');
    expect(await getById(env.DB, id)).not.toBeNull();
  });

  it('/admin/events shows at most the latest 200', async () => {
    const stmts = Array.from({ length: 205 }, (_, i) =>
      env.DB.prepare("INSERT INTO events (source, status, title, start_date, end_date, region, category) VALUES ('admin','approved',?, '2026-12-20','2026-12-21','제주시 동지역','기타')").bind(`행사${i}`));
    await env.DB.batch(stmts);
    const html = await text('/admin/events');
    expect((html.match(/>수정</g) ?? []).length).toBe(200);
    expect(html).toContain('행사204');
    expect(html).not.toContain('행사4<');
  });
});
