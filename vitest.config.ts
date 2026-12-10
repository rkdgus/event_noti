import { defineConfig } from 'vitest/config';
import { cloudflareTest, readD1Migrations } from '@cloudflare/vitest-pool-workers';

export default defineConfig(async () => {
  const migrations = await readD1Migrations('./migrations');
  return {
    plugins: [
      cloudflareTest({
        main: './src/index.ts',
        remoteBindings: false,
        wrangler: { configPath: './wrangler.jsonc' },
        miniflare: {
          // Exists because the bundled workerd doesn't support the wrangler.jsonc compatibility_date yet; remove once it does.
          compatibilityDate: '2026-08-22',
          bindings: {
            TEST_MIGRATIONS: migrations,
            ALLOW_TEST_CLOCK: '1',
            TOURAPI_KEY: 'test-tourapi-key',
            ADMIN_PASSWORD: 'test-admin-password',
            SESSION_SECRET: 'test-session-secret',
            TURNSTILE_SECRET: '1x0000000000000000000000000000000AA',
          },
        },
      }),
    ],
    test: { setupFiles: ['./test/setup.ts'] },
  };
});
