import type { Env } from '../../src/env';
import { signSession } from '../../src/services/auth';

export async function adminCookie(env: Pick<Env, 'SESSION_SECRET'>): Promise<string> {
  return `sess=${await signSession(env.SESSION_SECRET, Date.now() + 3600_000)}`;
}
