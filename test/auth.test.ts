import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import { app } from '../src/index';
import { signSession } from '../src/services/auth';
import { adminCookie } from './helpers/admin';

const ORIGIN = 'http://localhost';
function login(password: string, ip = '1.1.1.1', origin: string | null = ORIGIN, e: typeof env = env) {
  const headers: Record<string, string> = {
    'content-type': 'application/x-www-form-urlencoded', 'cf-connecting-ip': ip,
  };
  if (origin) headers.origin = origin;
  return app.request('/admin/login', { method: 'POST', body: new URLSearchParams({ password }), headers }, e);
}
const get = (cookie?: string) =>
  app.request('/admin', { headers: cookie ? { cookie } : {} }, env, undefined as never);

describe('admin auth', () => {
  it('redirects to login without cookie', async () => {
    const r = await get();
    expect(r.status).toBe(302);
    expect(r.headers.get('location')).toBe('/admin/login');
  });

  it('wrong password -> 401', async () => {
    const r = await login('nope', '2.2.2.2');
    expect(r.status).toBe(401);
    expect(await r.text()).toContain('비밀번호가 맞지 않아요.');
  });

  it('6th attempt -> 429, even with the right password', async () => {
    for (let i = 0; i < 5; i++) expect((await login('bad', '3.3.3.3')).status).toBe(401);
    const r = await login(env.ADMIN_PASSWORD, '3.3.3.3');
    expect(r.status).toBe(429);
    expect(await r.text()).toContain('로그인 시도가 너무 많아요. 15분 후에 다시 시도해 주세요.');
  });

  it('correct password -> 302 with sess cookie that works', async () => {
    const r = await login(env.ADMIN_PASSWORD, '4.4.4.4');
    expect(r.status).toBe(302);
    expect(r.headers.get('location')).toBe('/admin');
    const sc = r.headers.get('set-cookie')!;
    expect(sc).toMatch(/^sess=/);
    expect(sc).toContain('HttpOnly');
    expect(sc).toContain('Secure');
    expect(sc).toContain('SameSite=Lax');
    expect(sc).toContain('Path=/admin');
    expect(sc).toContain('Max-Age=2592000');
    const page = await get(sc.split(';')[0]);
    expect(page.status).toBe(200);
    expect(await page.text()).toContain('관리자');
  });

  it('adminCookie helper is accepted', async () => {
    expect((await get(await adminCookie(env))).status).toBe(200);
  });

  it('tampered or expired token redirects', async () => {
    const good = (await adminCookie(env)).slice(5);
    const [exp, sig] = good.split('.');
    expect((await get(`sess=${Number(exp) + 1000}.${sig}`)).status).toBe(302);
    expect((await get(`sess=${exp}.${sig.replace(/.$/, sig.endsWith('0') ? '1' : '0')}`)).status).toBe(302);
    const expired = await signSession(env.SESSION_SECRET, Date.now() - 1000);
    expect((await get(`sess=${expired}`)).status).toBe(302);
  });

  it('POST with foreign or missing Origin -> 403', async () => {
    expect((await login(env.ADMIN_PASSWORD, '5.5.5.5', 'https://evil.example')).status).toBe(403);
    expect((await login(env.ADMIN_PASSWORD, '5.5.5.5', null)).status).toBe(403);
    const lo = await app.request('/admin/logout', { method: 'POST', headers: { origin: 'https://evil.example', cookie: await adminCookie(env) } }, env);
    expect(lo.status).toBe(403);
  });

  it('logout clears cookie', async () => {
    const r = await app.request('/admin/logout', { method: 'POST', headers: { origin: ORIGIN, cookie: await adminCookie(env) } }, env);
    expect(r.status).toBe(302);
    expect(r.headers.get('set-cookie')).toMatch(/sess=;/);
  });

  it('malformed token redirects', async () => {
    expect((await get('sess=abc')).status).toBe(302);
  });

  it('unset/empty ADMIN_PASSWORD or SESSION_SECRET -> 503, no session', async () => {
    for (const over of [{ ADMIN_PASSWORD: '' }, { SESSION_SECRET: '' }]) {
      const e = { ...env, ...over } as typeof env;
      const r = await login('', '6.6.6.6', ORIGIN, e);
      expect(r.status).toBe(503);
      expect(r.headers.get('set-cookie')).toBeNull();
    }
  });

  it('empty submitted password -> 401', async () => {
    const r = await login('', '7.7.7.7');
    expect(r.status).toBe(401);
    expect(r.headers.get('set-cookie')).toBeNull();
  });
});
