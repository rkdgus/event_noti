import { describe, expect, it } from 'vitest';
import { parseExtracted, ClaudeExtractor, WorkersAiExtractor } from '../src/news/extract';
import { articleText } from '../src/news/article';

const TODAY = '2026-12-10';
const ev = (o: Record<string, unknown> = {}) =>
  JSON.stringify({
    is_event: true, title: '애월 마켓', start_date: '2026-12-12', end_date: '2026-12-13', weekdays: [6, 0],
    time_text: '10:00~17:00', place_name: '애월 해안', address: '제주시 애월읍 1', region: '제주시 서부(애월·한림·한경·추자)',
    category: '마켓', fee_text: '무료', summary: '애월에서 마켓이 열린다.', ...o,
  });

describe('parseExtracted', () => {
  it('parses JSON surrounded by prose', () => {
    const r = parseExtracted(`결과입니다:\n${ev()}\n끝`, TODAY);
    expect(r).toMatchObject({ is_event: true, title: '애월 마켓', start_date: '2026-12-12', weekdays: [0, 6], category: '마켓' });
  });
  it('invalid JSON -> reason', () => {
    expect(parseExtracted('not json {', TODAY)).toEqual({ is_event: false, reason: 'AI 응답 해석 실패' });
  });
  it('missing or fake start_date -> 날짜 없음', () => {
    expect(parseExtracted(ev({ start_date: null }), TODAY)).toEqual({ is_event: false, reason: '날짜 없음' });
    expect(parseExtracted(ev({ start_date: '2026-02-30' }), TODAY)).toEqual({ is_event: false, reason: '날짜 없음' });
  });
  it('past end_date -> 이미 끝난 행사', () => {
    expect(parseExtracted(ev({ start_date: '2026-12-01', end_date: '2026-12-05' }), TODAY)).toEqual({ is_event: false, reason: '이미 끝난 행사' });
  });
  it('end defaults to start; unknown category -> 기타; bad region -> null; bad weekdays -> null', () => {
    const r = parseExtracted(ev({ end_date: null, category: '뭐든', region: '서울', weekdays: [9] }), TODAY);
    expect(r).toMatchObject({ is_event: true, end_date: '2026-12-12', category: '기타', region: null, weekdays: null });
  });
  it('is_event false always yields fixed reason, ignoring AI text', () => {
    expect(parseExtracted('{"is_event":false}', TODAY)).toEqual({ is_event: false, reason: '행사 아님' });
    expect(parseExtracted(JSON.stringify({ is_event: false, reason: '기사에 따르면 '.repeat(30) }), TODAY)).toEqual({ is_event: false, reason: '행사 아님' });
  });
  it('rejects end_date more than 400 days out', () => {
    expect(parseExtracted(ev({ start_date: '2026-12-12', end_date: '2028-01-30' }), TODAY)).toEqual({ is_event: false, reason: '날짜 없음' });
  });
});

describe('extraction prompt and categories', () => {
  it('accepts 스포츠·대회 and the prompt describes races', async () => {
    expect(parseExtracted(ev({ category: '스포츠·대회' }), TODAY)).toMatchObject({ category: '스포츠·대회' });
    let body = '';
    const f = (async (_u: any, init: any) => { body = String(init.body); return new Response(JSON.stringify({ content: [{ text: ev() }] }), { status: 200 }); }) as typeof fetch;
    await new ClaudeExtractor('key', f).extract({ title: 't', text: 'x', published_at: null, today: TODAY });
    const p = JSON.parse(body).messages[0].content as string;
    expect(p).toContain('스포츠·대회');
    expect(p).toContain('철인3종');
    expect(p).toContain('참가자 모집');
    expect(p).toContain('우승');
  });
});

describe('ClaudeExtractor', () => {
  it('calls Messages API and parses', async () => {
    let seen: any;
    const f = (async (url: any, init: any) => {
      seen = { url: String(url), init };
      return new Response(JSON.stringify({ content: [{ text: ev() }] }), { status: 200 });
    }) as typeof fetch;
    const r = await new ClaudeExtractor('key', f).extract({ title: 't', text: 'x', published_at: null, today: TODAY });
    expect(r.is_event).toBe(true);
    expect(seen.url).toBe('https://api.anthropic.com/v1/messages');
    expect(seen.init.headers['x-api-key']).toBe('key');
    expect(JSON.parse(seen.init.body).model).toBe('claude-haiku-5-5');
    expect(seen.init.signal).toBeInstanceOf(AbortSignal);
  });
  it('throws on HTTP error', async () => {
    const f = (async () => new Response('no', { status: 500 })) as typeof fetch;
    await expect(new ClaudeExtractor('k', f).extract({ title: 't', text: 'x', published_at: null, today: TODAY })).rejects.toThrow();
  });
});

describe('articleText', () => {
  it('prefers article container, drops scripts, truncates', async () => {
    const html = `<body><nav>메뉴</nav><div id="article-view-content-div"><p>본문 &amp; 내용</p><script>var x=1</script></div></body>`;
    expect(await articleText(html)).toBe('본문 & 내용');
    const long = `<article>${'가'.repeat(5000)}</article>`;
    expect((await articleText(long)).length).toBe(4000);
    expect(await articleText('<body><style>a{}</style>안녕</body>')).toBe('안녕');
  });
});

describe('WorkersAiExtractor', () => {
  const a = { title: 't', text: 'x', published_at: null, today: TODAY };
  it('handles string and object responses', async () => {
    const mk = (out: unknown) => ({ run: async () => out }) as any;
    expect((await new WorkersAiExtractor(mk({ response: ev() }), 'm').extract(a)).is_event).toBe(true);
    expect((await new WorkersAiExtractor(mk(ev()), 'm').extract(a)).is_event).toBe(true);
    expect((await new WorkersAiExtractor(mk({ response: JSON.parse(ev()) }), 'm').extract(a)).is_event).toBe(true);
  });
  it('handles OpenAI-style choices response', async () => {
    const out = { choices: [{ message: { role: 'assistant', content: '```json\n' + ev() + '\n```' } }] };
    const r = await new WorkersAiExtractor({ run: async () => out } as any, 'm').extract(a);
    expect(r).toMatchObject({ is_event: true, title: '애월 마켓' });
  });
  it('throws when choices content is empty', async () => {
    const out = { choices: [{ message: { role: 'assistant', content: '', reasoning_content: 'thinking...' } }] };
    await expect(new WorkersAiExtractor({ run: async () => out } as any, 'm').extract(a)).rejects.toThrow();
    await expect(new WorkersAiExtractor({ run: async () => ({}) } as any, 'm').extract(a)).rejects.toThrow();
  });
  it('disables thinking via chat_template_kwargs', async () => {
    let input: any;
    const ai = { run: async (_m: string, i: any) => ((input = i), { response: ev() }) } as any;
    await new WorkersAiExtractor(ai, 'm').extract(a);
    expect(input.chat_template_kwargs.enable_thinking).toBe(false);
    expect(input.max_tokens).toBe(800);
  });
});

describe('parseExtracted weekday names', () => {
  const wd = (weekdays: unknown) => (parseExtracted(ev({ weekdays }), TODAY) as any).weekdays;
  it('Korean names', () => expect(wd(['토요일', '일요일'])).toEqual([0, 6]));
  it('English names, case-insensitive, 3-letter', () => expect(wd(['Saturday', 'sun'])).toEqual([0, 6]));
  it('drops unknown tokens', () => expect(wd(['토', 'x'])).toEqual([6]));
  it('all unknown -> null', () => expect(wd(['x'])).toBeNull());
  it('numeric strings', () => expect(wd(['6', '0'])).toEqual([0, 6]));
});
