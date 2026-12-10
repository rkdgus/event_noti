import { Hono } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import type { MiddlewareHandler } from 'hono';
import type { Env } from '../env';
import { safeEqual, signSession, verifySession } from '../services/auth';
import { Layout } from '../views/layout';
import { LoginPage } from '../views/admin/login';

export const admin = new Hono<{ Bindings: Env }>();

const MAX_FAILS = 5;
const WINDOW_SECONDS = 900;
const SESSION_SECONDS = 30 * 24 * 3600;

export const requireAdmin: MiddlewareHandler<{ Bindings: Env }> = async (c, next) => {
  const token = getCookie(c, 'sess');
  if (!c.env.SESSION_SECRET || !token || !(await verifySession(c.env.SESSION_SECRET, token))) return c.redirect('/admin/login');
  await next();
};

// CSRF guard for every non-GET request under /admin.
admin.use('*', async (c, next) => {
  const m = c.req.method;
  if (m !== 'GET' && m !== 'HEAD' && m !== 'OPTIONS') {
    const origin = c.req.header('origin');
    const ok = origin
      ? origin === new URL(c.req.url).origin
      : c.req.header('sec-fetch-site') === 'same-origin';
    if (!ok) return c.text('허용되지 않은 요청이에요.', 403);
  }
  await next();
});

admin.use('*', async (c, next) => {
  if (c.req.path === '/admin/login') return next();
  return requireAdmin(c, next);
});

admin.get('/login', (c) => c.html(<LoginPage />));

admin.post('/login', async (c) => {
  if (!c.env.ADMIN_PASSWORD || !c.env.SESSION_SECRET) {
    return c.text('관리자 설정이 완료되지 않았어요.', 503);
  }
  const ip = c.req.header('cf-connecting-ip') ?? 'unknown';
  const key = `login:${ip}`;
  const fails = Number((await c.env.KV.get(key)) ?? '0');
  if (fails >= MAX_FAILS) {
    return c.html(<LoginPage error="로그인 시도가 너무 많아요. 15분 후에 다시 시도해 주세요." />, 429);
  }
  const body = await c.req.parseBody();
  const password = typeof body.password === 'string' ? body.password : '';
  if (!password || !(await safeEqual(password, c.env.ADMIN_PASSWORD))) {
    await c.env.KV.put(key, String(fails + 1), { expirationTtl: WINDOW_SECONDS });
    return c.html(<LoginPage error="비밀번호가 맞지 않아요." />, 401);
  }
  const token = await signSession(c.env.SESSION_SECRET, Date.now() + SESSION_SECONDS * 1000);
  setCookie(c, 'sess', token, {
    httpOnly: true, secure: true, sameSite: 'Lax', path: '/admin', maxAge: SESSION_SECONDS,
  });
  return c.redirect('/admin');
});

admin.post('/logout', (c) => {
  deleteCookie(c, 'sess', { path: '/admin' });
  return c.redirect('/admin/login');
});

// Placeholder; the dashboard arrives in Task 8.
admin.get('/', (c) => c.html(<Layout title="관리자 - 제주 행사 모아보기"><h1>관리자</h1></Layout>));
