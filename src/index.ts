import { Hono } from 'hono';
import type { Env } from './env';

const app = new Hono<{ Bindings: Env }>();

app.get('/healthz', (c) => c.text('ok'));

async function scheduled(_event: ScheduledController, _env: Env, _ctx: ExecutionContext): Promise<void> {
  // later tasks dispatch on event.cron
}

export { app };
export default { fetch: app.fetch, scheduled };
