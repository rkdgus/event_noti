import type { Context } from 'hono';
import type { Env } from '../env';

/** Current time; the x-test-now header is honored only when ALLOW_TEST_CLOCK === "1". */
export function nowOf(c: Context<{ Bindings: Env }>): Date {
  if (c.env.ALLOW_TEST_CLOCK === '1') {
    const h = c.req.header('x-test-now');
    if (h) {
      const d = new Date(h);
      if (!isNaN(d.getTime())) return d;
    }
  }
  return new Date();
}
