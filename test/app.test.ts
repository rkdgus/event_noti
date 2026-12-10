import { env } from 'cloudflare:workers';
import { beforeEach, describe, expect, it } from 'vitest';
import { app } from '../src/index';
import { insertEvent } from '../src/db/events';
import type { EventInput } from '../src/domain/validate';

const TUE = { 'x-test-now': '2026-12-15T03:00:00Z' };
const base: EventInput = {
  title: '행사', start_date: '2026-12-16', end_date: '2026-12-17', weekdays: null,
  time_text: null, place_name: null, address: null, region: '제주시 동지역', category: '기타',
  fee_text: null, description: null, link_url: null, submitter_contact: null,
};
const ins = (o: Partial<EventInput>) => insertEvent(env.DB, { ...base, source: 'admin', status: 'approved', ...o });

beforeEach(async () => { await env.DB.prepare('DELETE FROM events').run(); });

describe('security headers', () => {
  it('sets frame protection, nosniff and a referrer policy without restricting scripts', async () => {
    const r = await app.request('/', { headers: TUE }, env);
    expect(r.headers.get('x-frame-options')).toBe('DENY');
    expect(r.headers.get('x-content-type-options')).toBe('nosniff');
    expect(r.headers.get('content-security-policy')).toContain("frame-ancestors 'none'");
    expect(r.headers.get('content-security-policy')).not.toMatch(/script-src|default-src/);
    // no-referrer would make browsers send "Origin: null" on same-origin form POSTs (breaks admin CSRF check)
    expect(r.headers.get('referrer-policy')).toBe('strict-origin-when-cross-origin');
  });
});

describe('error pages', () => {
  it('unknown path -> Korean 404 page in the layout', async () => {
    const r = await app.request('/no-such-page', {}, env);
    expect(r.status).toBe(404);
    const html = await r.text();
    expect(html).toContain('<html lang="ko">');
    expect(html).toContain('페이지를 찾을 수 없어요.');
  });

  it('unhandled error -> Korean 500 page', async () => {
    const r = await app.request('/', { headers: TUE }, { ...env, DB: undefined } as any);
    expect(r.status).toBe(500);
    const html = await r.text();
    expect(html).toContain('잠시 후 다시 시도해 주세요.');
    expect(html).not.toMatch(/TypeError|stack/i);
  });
});

describe('half-filled custom range', () => {
  beforeEach(async () => {
    await ins({ title: '가까운행사', start_date: '2026-12-16', end_date: '2026-12-17' });
    await ins({ title: '크리스마스행사', start_date: '2026-12-25', end_date: '2026-12-26' });
    await ins({ title: '여름행사', start_date: '2027-07-01', end_date: '2027-07-02' });
  });

  it('only from -> from..9999-12-31', async () => {
    const html = await (await app.request('/?from=2026-12-20', { headers: TUE }, env)).text();
    expect(html).not.toContain('가까운행사');
    expect(html).toContain('크리스마스행사');
    expect(html).toContain('여름행사');
    expect(html).toContain('value="2026-12-20"');
    expect(html).not.toContain('9999-12-31');
  });

  it('only to -> today..to', async () => {
    const html = await (await app.request('/?to=2026-12-20', { headers: TUE }, env)).text();
    expect(html).toContain('가까운행사');
    expect(html).not.toContain('크리스마스행사');
    expect(html).not.toContain('여름행사');
    expect(html).toContain('value="2026-12-20"');
  });
});
