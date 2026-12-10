const enc = new TextEncoder();

async function hmacKey(secret: string): Promise<CryptoKey> {
  return crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
}

const toHex = (buf: ArrayBuffer): string =>
  [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');

async function sign(secret: string, data: string): Promise<string> {
  return toHex(await crypto.subtle.sign('HMAC', await hmacKey(secret), enc.encode(data)));
}

/** Constant-time string compare: compares fixed-length HMAC digests, independent of input length. */
export async function safeEqual(a: string, b: string): Promise<boolean> {
  const key = await hmacKey('safe-equal');
  const [da, db] = await Promise.all([
    crypto.subtle.sign('HMAC', key, enc.encode(a)),
    crypto.subtle.sign('HMAC', key, enc.encode(b)),
  ]);
  const x = new Uint8Array(da);
  const y = new Uint8Array(db);
  let diff = 0;
  for (let i = 0; i < x.length; i++) diff |= x[i] ^ y[i];
  return diff === 0;
}

export async function signSession(secret: string, expiresAt: number): Promise<string> {
  return `${expiresAt}.${await sign(secret, String(expiresAt))}`;
}

export async function verifySession(secret: string, token: string, now: number = Date.now()): Promise<boolean> {
  const dot = token.indexOf('.');
  if (dot < 1) return false;
  const exp = token.slice(0, dot);
  if (!/^\d+$/.test(exp)) return false;
  const expected = await sign(secret, exp);
  if (!(await safeEqual(token.slice(dot + 1), expected))) return false;
  return Number(exp) > now;
}
