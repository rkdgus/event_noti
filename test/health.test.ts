import { env, exports } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';

describe('scaffold', () => {
  it('GET /healthz returns ok', async () => {
    const res = await exports.default.fetch('http://example.com/healthz');
    expect(res.status).toBe(200);
    expect(await res.text()).toBe('ok');
  });

  it('seeds the 7 news sources', async () => {
    const row = await env.DB.prepare('SELECT count(*) AS n FROM news_sources').first<{ n: number }>();
    expect(row?.n).toBe(7);
  });
});
