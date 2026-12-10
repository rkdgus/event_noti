import { env } from 'cloudflare:workers';
import { beforeEach, describe, expect, it } from 'vitest';
import { app } from '../src/index';
import { insertEvent } from '../src/db/events';
import type { EventInput } from '../src/domain/validate';

const base: EventInput = {
  title: '행사', start_date: '2026-12-01', end_date: '2026-12-31', weekdays: null,
  time_text: null, place_name: null, address: null, region: '제주시 동지역', category: '기타',
  fee_text: null, description: null, link_url: null, submitter_contact: null,
};
const ins = (o: Partial<EventInput> & { status?: any; image_url?: string } = {}) =>
  insertEvent(env.DB, { ...base, source: 'admin', status: 'approved', ...o });
// Tuesday 2026-12-15 noon KST
const TUE = { 'x-test-now': '2026-12-15T03:00:00Z' };
const get = (path: string, headers: Record<string, string> = TUE) => app.request(path, { headers }, env);

beforeEach(async () => {
  await env.DB.prepare('DELETE FROM events').run();
});

describe('list', () => {
  it('shows approved, hides pending', async () => {
    await ins({ title: '보이는행사' });
    await ins({ title: '대기행사', status: 'pending' });
    const html = await (await get('/')).text();
    expect(html).toContain('제주 행사 모아보기');
    expect(html).toContain('보이는행사');
    expect(html).not.toContain('대기행사');
  });

  it('today on a Tuesday excludes the Saturday market', async () => {
    await ins({ title: '토요장터', weekdays: [6] });
    await ins({ title: '매일행사' });
    const html = await (await get('/?p=today')).text();
    expect(html).not.toContain('토요장터');
    expect(html).toContain('매일행사');
  });

  it('shows weekly label and in-progress', async () => {
    await ins({ title: '토요장터', weekdays: [6] });
    await ins({ title: '진행행사', start_date: '2026-12-10', end_date: '2026-12-20' });
    const html = await (await get('/')).text();
    expect(html).toContain('매주 토 · 다음 12.19');
    expect(html).toContain('진행 중');
  });

  it('empty state and invalid query values ignored', async () => {
    const html = await (await get('/?from=zzz&to=2026-99-99&region=nope&category=x')).text();
    expect(html).toContain('조건에 맞는 행사가 없어요.');
  });
});

describe('detail', () => {
  it('escapes title and hides contact; has map links', async () => {
    const id = await ins({
      title: '<script>alert(1)</script>', submitter_contact: 'secret-contact-0101',
      place_name: '애월 해변', address: '제주 애월읍 1', link_url: 'https://example.com/x',
    });
    const html = await (await get(`/events/${id}`)).text();
    expect(html).toContain('&lt;script&gt;');
    expect(html).not.toContain('<script>alert');
    expect(html).not.toContain('secret-contact-0101');
    expect(html).toContain('https://map.kakao.com/?q=' + encodeURIComponent('애월 해변'));
    expect(html).toContain('https://map.naver.com/p/search/' + encodeURIComponent('애월 해변'));
    expect(html).toContain('https://example.com/x');
  });

  it('404 for pending or bad id', async () => {
    const id = await ins({ status: 'pending' });
    expect((await get(`/events/${id}`)).status).toBe(404);
    expect((await get('/events/abc')).status).toBe(404);
  });
});
