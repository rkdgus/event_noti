import xml from './fixtures/rss.xml?raw';
import { describe, expect, it } from 'vitest';
import { parseRss } from '../src/news/rss';
import { looksLikeEvent } from '../src/news/filter';


describe('parseRss', () => {
  it('parses items, CDATA, html-stripped summary, ISO date', () => {
    const items = parseRss(xml);
    expect(items).toHaveLength(3);
    expect(items[0].title).toBe('애월서 주말 플리마켓 열린다');
    expect(items[0].url).toBe('https://news.example/a/1');
    expect(items[0].summary).toBe('이번 주말 애월 해안에서 & 마켓이 열린다.');
    expect(items[0].published_at).toBe('2026-12-11T00:00:00.000Z');
    expect(items[1].published_at).toBeNull();
    expect(items[2].summary).toBe('');
  });
  it('drops items whose link is not http(s)', () => {
    const bad = '<rss><channel><item><title>축제</title><link>javascript:alert(1)</link></item><item><title>공연</title><link> https://ok.example/1 </link></item></channel></rss>';
    const items = parseRss(bad);
    expect(items.map((i) => i.url)).toEqual(['https://ok.example/1']);
  });
  it('handles a single item and empty/invalid xml', () => {
    const one = '<rss><channel><item><title>축제</title><link>https://a.example/1</link></item></channel></rss>';
    expect(parseRss(one)).toHaveLength(1);
    expect(parseRss('<rss><channel></channel></rss>')).toEqual([]);
    expect(parseRss('not xml')).toEqual([]);
  });
});

describe('looksLikeEvent', () => {
  it('matches keywords and excludes', () => {
    expect(looksLikeEvent('애월서 주말 플리마켓 열린다', '')).toBe(true);
    expect(looksLikeEvent('제주도의회 예산 심사', '')).toBe(false);
    expect(looksLikeEvent('탐라문화제 성료', '')).toBe(false);
    expect(looksLikeEvent('벚꽃 축제 성료', '내년 축제 개최 예정')).toBe(true);
    expect(looksLikeEvent('', '체험 행사')).toBe(true);
  });
  it('covers sports races and excludes result articles', () => {
    expect(looksLikeEvent('제주 국제 트레일러닝 대회 참가자 모집', '')).toBe(true);
    expect(looksLikeEvent('한라산 트레일 대회 우승', '')).toBe(false);
    expect(looksLikeEvent('서귀포 오픈워터 수영대회 내달 열린다', '')).toBe(true);
    expect(looksLikeEvent('제주 철인3종 대회 입상자', '')).toBe(false);
    expect(looksLikeEvent('걷기 이벤트', '')).toBe(true);
  });
});
