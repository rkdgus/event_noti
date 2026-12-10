import { Hono } from 'hono';
import { secureHeaders } from 'hono/secure-headers';
import type { Env } from './env';
import { publicRoutes } from './routes/public';
import { admin } from './routes/admin';
import { submitRoutes } from './routes/submit';
import { syncTourApi } from './sync/tourapi';
import { todayKst } from './domain/dates';
import { collectNews } from './news/collect';
import { ErrorPage } from './views/error';

const app = new Hono<{ Bindings: Env }>();

// Frame protection, nosniff and a referrer policy only. No script-src: the Turnstile script
// (challenges.cloudflare.com) and inline scripts must keep working. The referrer policy must not be
// 'no-referrer', or browsers send "Origin: null" on same-origin form POSTs and the admin CSRF check fails.
app.use('*', secureHeaders({
  xFrameOptions: 'DENY',
  referrerPolicy: 'strict-origin-when-cross-origin',
  contentSecurityPolicy: { frameAncestors: ["'none'"] },
}));
app.notFound((c) => c.html(ErrorPage({ message: '페이지를 찾을 수 없어요.' }), 404));
app.onError((err, c) => {
  console.error('unhandled error', c.req.method, c.req.path, err);
  return c.html(ErrorPage({ message: '잠시 후 다시 시도해 주세요.' }), 500);
});

app.get('/healthz', (c) => c.text('ok'));
app.route('/', publicRoutes);
app.route('/', submitRoutes);
app.route('/admin', admin);

async function scheduled(event: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void> {
  if (event.cron === '0 18 * * *') {
    ctx.waitUntil(syncTourApi(env, todayKst()));
  }
  if (event.cron === '0 * * * *') {
    ctx.waitUntil(collectNews(env, todayKst()));
  }
}

export { app };
export default { fetch: app.fetch, scheduled };
