export function safeUrl(u: string | null): string | null {
  if (!u) return null;
  if (/^https?:\/\/\S+$/i.test(u)) return u;
  if (/^\/img\/[0-9a-f-]{36}$/i.test(u)) return u;
  return null;
}
