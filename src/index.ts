import { Hono } from 'hono';
import type { Env } from './env';
import { publicRoutes } from './routes/public';
import { admin } from './routes/admin';
import { submitRoutes } from './routes/submit';

const app = new Hono<{ Bindings: Env }>();


app.get('/healthz', (c) => c.text('ok'));
app.route('/', publicRoutes);
app.route('/', submitRoutes);
app.route('/admin', admin);

async function scheduled(_event: ScheduledController, _env: Env, _ctx: ExecutionContext): Promise<void> {
  // later tasks dispatch on event.cron
}

export { app };
export default { fetch: app.fetch, scheduled };
