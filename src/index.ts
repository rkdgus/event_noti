import { Hono } from 'hono';
import type { Env } from './env';
import { publicRoutes } from './routes/public';
import { admin } from './routes/admin';
import { submitRoutes } from './routes/submit';
import { syncTourApi } from './sync/tourapi';
import { todayKst } from './domain/dates';

const app = new Hono<{ Bindings: Env }>();


app.get('/healthz', (c) => c.text('ok'));
app.route('/', publicRoutes);
app.route('/', submitRoutes);
app.route('/admin', admin);

async function scheduled(event: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void> {
  if (event.cron === '0 18 * * *') {
    ctx.waitUntil(syncTourApi(env, todayKst()));
  }
  // later tasks dispatch on other crons
}

export { app };
export default { fetch: app.fetch, scheduled };
