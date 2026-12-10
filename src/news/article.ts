const MAX_CHARS = 4000;
const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

function decode(s: string): string {
  return s.replace(/&(#\d+|#x[0-9a-f]+|[a-z]+);/gi, (m, e: string) => {
    if (e[0] === '#') {
      const n = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : '';
    }
    return ENTITIES[e.toLowerCase()] ?? m;
  });
}

// Main text of an article page. Used only in memory; never stored.
export async function articleText(html: string): Promise<string> {
  const bufs = { content: '', article: '', body: '' };
  let skip = 0;
  const collector = (key: keyof typeof bufs) => ({
    text(t: { text: string }) {
      if (!skip) bufs[key] += t.text;
    },
  });
  const skipper = {
    element(el: { onEndTag?: (h: () => void) => void }) {
      skip++;
      el.onEndTag?.(() => { skip--; });
    },
  };
  const rw = new HTMLRewriter()
    .on('script, style, noscript', skipper as any)
    .on('#article-view-content-div', collector('content'))
    .on('article', collector('article'))
    .on('body', collector('body'));
  await rw.transform(new Response(html)).text();
  const clean = (s: string) => decode(s).replace(/\s+/g, ' ').trim();
  const pick = [bufs.content, bufs.article, bufs.body].map(clean).find((s) => s) ?? '';
  return pick.slice(0, MAX_CHARS);
}
