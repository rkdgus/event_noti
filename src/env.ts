export interface Env {
  DB: D1Database;
  KV: KVNamespace;
  AI: Ai;
  TURNSTILE_SITE_KEY: string;
  EXTRACTOR: 'workers-ai' | 'claude';
  WORKERS_AI_MODEL: string;
  // secrets
  TOURAPI_KEY: string;
  ADMIN_PASSWORD: string;
  SESSION_SECRET: string;
  TURNSTILE_SECRET: string;
  ANTHROPIC_API_KEY?: string;
  // honored only in tests (vitest config sets "1")
  ALLOW_TEST_CLOCK?: string;
}
