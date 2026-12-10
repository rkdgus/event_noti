import { XMLParser } from 'fast-xml-parser';

export type RssItem = { title: string; url: string; published_at: string | null; summary: string };

const parser = new XMLParser({ ignoreAttributes: true, parseTagValue: false, trimValues: true });

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

function text(v: unknown): string {
  if (typeof v === 'string') return v;
  if (typeof v === 'number') return String(v);
  if (v && typeof v === 'object' && '#text' in v) return text((v as any)['#text']);
  return '';
}

function stripHtml(s: string): string {
  return s
    .replace(/<[^>]*>/g, ' ')
    .replace(/&(#\d+|#x[0-9a-f]+|[a-z]+);/gi, (m, e: string) => {
      if (e[0] === '#') {
        const n = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
        return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : '';
      }
      return ENTITIES[e.toLowerCase()] ?? m;
    })
    .replace(/\s+/g, ' ')
    .trim();
}

export function parseRss(xml: string): RssItem[] {
  let doc: any;
  try {
    doc = parser.parse(xml);
  } catch {
    return [];
  }
  const raw = doc?.rss?.channel?.item;
  const list: any[] = Array.isArray(raw) ? raw : raw ? [raw] : [];
  const out: RssItem[] = [];
  for (const it of list) {
    const url = text(it?.link).trim();
    const title = stripHtml(text(it?.title));
    if (!/^https?:\/\//i.test(url) || !title) continue;
    const t = Date.parse(text(it?.pubDate));
    out.push({
      title,
      url,
      published_at: Number.isNaN(t) ? null : new Date(t).toISOString(),
      summary: stripHtml(text(it?.description)),
    });
  }
  return out;
}
