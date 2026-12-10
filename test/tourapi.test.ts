import { env } from 'cloudflare:workers';
import { beforeEach, describe, expect, it } from 'vitest';
import list2 from './fixtures/tourapi-list-2.json';
import listSingle from './fixtures/tourapi-list-single.json';
const errorXml = '<OpenAPI_ServiceResponse><cmmMsgHeader><errMsg>SERVICE ERROR</errMsg><returnReasonCode>30</returnReasonCode></cmmMsgHeader></OpenAPI_ServiceResponse>';
import common from './fixtures/tourapi-common.json';
import intro from './fixtures/tourapi-intro.json';
import { app } from '../src/index';
import { adminCookie } from './helpers/admin';
import { countingDb } from './helpers/count-db';
import { fetchFestivals, mapItem, resetTourApiTransport, syncTourApi } from '../src/sync/tourapi';

const TODAY = '2026-12-10';
const json = (o: unknown) => new Response(JSON.stringify(o), { status: 200 });

function mock(list: () => Response, calls: string[] = []): typeof fetch {
  return (async (input: any) => {
    const url = String(input);
    calls.push(url);
    if (url.includes('searchFestival2')) return list();
    if (url.includes('detailCommon2')) return json(common);
    if (url.includes('detailIntro2')) return json(intro);
    throw new Error('unexpected ' + url);
  }) as typeof fetch;
}
const row = (ext: string) =>
  env.DB.prepare("SELECT * FROM events WHERE source='tourapi' AND external_id=?").bind(ext).first<any>();

beforeEach(async () => {
  resetTourApiTransport();
  await env.DB.prepare('DELETE FROM events').run();
});

describe('mapItem / fetchFestivals', () => {
  it('maps two list items', async () => {
    const items = await fetchFestivals('k', TODAY, mock(() => json(list2)));
    expect(items).toHaveLength(2);
    const a = mapItem(items[0], { ...common.response.body.items.item[0], ...intro.response.body.items.item[0] });
    expect(a).toMatchObject({
      external_id: '1001', title: '제주 들불축제', start_date: '2026-12-20', end_date: '2026-12-22',
      category: '축제', region: '제주시 서부(애월·한림·한경·추자)', description: '불을 놓는 전통 축제\n즐겨보세요.',
      link_url: 'https://www.jeju.go.kr/fire', time_text: '18:00~21:00', fee_text: '무료', place_name: '새별오름',
      image_url: 'https://tong.visitkorea.or.kr/cms/resource/1001.jpg',
    });
    const b = mapItem(items[1]);
    expect(b.region).toBe('서귀포시 동지역');
    expect(b.image_url).toBeNull();
  });

  it('classifies category by title keywords (sports first)', () => {
    const cat = (title: string) => mapItem({ contentid: '1', title, eventstartdate: '20261220' }).category;
    expect(cat('제주 국제 마라톤')).toBe('스포츠·대회');
    expect(cat('철인3종 대회')).toBe('스포츠·대회');
    expect(cat('오픈워터 수영')).toBe('스포츠·대회');
    expect(cat('트레일 걷기')).toBe('스포츠·대회');
    expect(cat('마라톤 기념 콘서트')).toBe('스포츠·대회');
    expect(cat('봄 음악회')).toBe('공연·전시');
    expect(cat('뮤지컬 갈라')).toBe('공연·전시');
    expect(cat('사진 전시')).toBe('공연·전시');
    expect(cat('토요 장터')).toBe('마켓');
    expect(cat('감귤 체험')).toBe('체험·교육');
    expect(cat('들불축제')).toBe('축제');
  });

  it('re-syncing a changed non-admin row reclassifies; admin_edited keeps its category', async () => {
    await syncTourApi(env, TODAY, mock(() => json(list2)));
    expect((await row('1001')).category).toBe('축제');
    const renamed = JSON.parse(JSON.stringify(list2));
    renamed.response.body.items.item[0].title = '제주 한라산 트레일런 대회';
    await syncTourApi(env, TODAY, mock(() => json(renamed)));
    expect((await row('1001')).category).toBe('스포츠·대회');
    await env.DB.prepare("UPDATE events SET admin_edited=1, category='마켓' WHERE external_id='1001'").run();
    renamed.response.body.items.item[0].title = '제주 마라톤';
    await syncTourApi(env, TODAY, mock(() => json(renamed)));
    expect((await row('1001')).category).toBe('마켓');
  });

  it('handles single-object items', async () => {
    const items = await fetchFestivals('k', TODAY, mock(() => json(listSingle)));
    expect(items.map((i) => i.contentid)).toEqual(['1001']);
  });
});

describe('syncTourApi', () => {
  it('inserts approved rows with detail', async () => {
    const r = await syncTourApi(env, TODAY, mock(() => json(list2)));
    expect(r).toEqual({ upserted: 2, removed: 0, skipped: false });
    const a = await row('1001');
    expect(a.status).toBe('approved');
    expect(a.fee_text).toBe('무료');
  });

  it('XML error body with HTTP 200 -> skipped, nothing touched', async () => {
    await syncTourApi(env, TODAY, mock(() => json(list2)));
    const r = await syncTourApi(env, TODAY, mock(() => new Response(errorXml, { status: 200 })));
    expect(r.skipped).toBe(true);
    expect((await row('1001')).source_removed).toBe(0);
    expect((await row('1002')).source_removed).toBe(0);
  });

  it('non-200 and bad resultCode are skipped', async () => {
    expect((await syncTourApi(env, TODAY, mock(() => new Response('x', { status: 500 })))).skipped).toBe(true);
    const bad = { response: { header: { resultCode: '0030', resultMsg: 'x' } } };
    expect((await syncTourApi(env, TODAY, mock(() => json(bad)))).skipped).toBe(true);
  });

  it('absent row is marked removed; reappearing clears it; single-item response works', async () => {
    await syncTourApi(env, TODAY, mock(() => json(list2)));
    const r = await syncTourApi(env, TODAY, mock(() => json(listSingle)));
    expect(r).toMatchObject({ removed: 1, skipped: false });
    expect((await row('1002')).source_removed).toBe(1);
    expect((await row('1001')).source_removed).toBe(0);
    await syncTourApi(env, TODAY, mock(() => json(list2)));
    expect((await row('1002')).source_removed).toBe(0);
  });

  it('admin_edited row keeps its edits; hidden stays hidden', async () => {
    await syncTourApi(env, TODAY, mock(() => json(list2)));
    await env.DB.prepare("UPDATE events SET admin_edited=1, category='마켓', title='수정됨' WHERE external_id='1001'").run();
    await env.DB.prepare("UPDATE events SET status='hidden' WHERE external_id='1002'").run();
    const changed = JSON.parse(JSON.stringify(list2));
    changed.response.body.items.item[0].title = '바뀐 제목';
    changed.response.body.items.item[1].title = '바뀐 제목2';
    await syncTourApi(env, TODAY, mock(() => json(changed)));
    const a = await row('1001');
    expect([a.category, a.title, a.last_seen_at !== null]).toEqual(['마켓', '수정됨', true]);
    const b = await row('1002');
    expect([b.status, b.title]).toEqual(['hidden', '바뀐 제목2']);
  });

  it('unchanged rows with detail do not re-call detail; NULL description does', async () => {
    await syncTourApi(env, TODAY, mock(() => json(list2)));
    const calls: string[] = [];
    await syncTourApi(env, TODAY, mock(() => json(list2), calls));
    expect(calls.filter((u) => u.includes('detail'))).toHaveLength(0);
    await env.DB.prepare("UPDATE events SET description=NULL WHERE external_id='1002'").run();
    const calls2: string[] = [];
    await syncTourApi(env, TODAY, mock(() => json(list2), calls2));
    expect(calls2.filter((u) => u.includes('detail'))).toHaveLength(2);
  });

  it('missing key -> skipped', async () => {
    expect((await syncTourApi({ ...env, TOURAPI_KEY: '' }, TODAY, mock(() => json(list2)))).skipped).toBe(true);
  });
});

describe('POST /admin/tourapi/run', () => {
  it('requires admin session and same-origin', async () => {
    const anon = await app.request('/admin/tourapi/run', { method: 'POST', headers: { origin: 'http://localhost' } }, env);
    expect(anon.status).toBe(302);
    const csrf = await app.request('/admin/tourapi/run', {
      method: 'POST', headers: { cookie: await adminCookie(env), origin: 'http://evil.com' },
    }, env);
    expect(csrf.status).toBe(403);
  });
});

function bulk(n: number, over: Record<string, string> = {}) {
  return {
    response: {
      header: { resultCode: '0000', resultMsg: 'OK' },
      body: {
        items: { item: Array.from({ length: n }, (_, i) => ({
          contentid: String(2000 + i), title: `행사${i}`, addr1: '제주특별자치도 제주시 일도동',
          eventstartdate: '20261215', eventenddate: '20261220', firstimage: '', ...over,
        })) },
        totalCount: n,
      },
    },
  };
}

describe('fix round 1', () => {
  it('stays within the subrequest budget and still persists all rows', async () => {
    const calls: string[] = [];
    const r = await syncTourApi(env, TODAY, mock(() => json(bulk(60)), calls));
    expect(calls.length).toBeLessThanOrEqual(45);
    expect(r.upserted).toBe(60);
    const n = await env.DB.prepare("SELECT COUNT(*) c FROM events WHERE source='tourapi'").first<any>();
    expect(n.c).toBe(60);
    const nulls = await env.DB.prepare("SELECT COUNT(*) c FROM events WHERE description IS NULL").first<any>();
    expect(nulls.c).toBeGreaterThan(0);
  });

  it('queries from today-365d and keeps an ongoing festival; drops ended ones', async () => {
    const calls: string[] = [];
    const data = bulk(2);
    data.response.body.items.item[0].eventstartdate = '20261101';
    data.response.body.items.item[0].eventenddate = '20261231';
    data.response.body.items.item[1].eventstartdate = '20251101';
    data.response.body.items.item[1].eventenddate = '20251201';
    await syncTourApi(env, TODAY, mock(() => json(data), calls));
    expect(calls[0]).toContain('eventStartDate=20251210');
    expect(await row('2000')).not.toBeNull();
    expect(await row('2001')).toBeNull();
    const again = await syncTourApi(env, TODAY, mock(() => json(data)));
    expect(again.removed).toBe(0);
    expect((await row('2000')).source_removed).toBe(0);
  });

  it('skips removal when it would flag most rows', async () => {
    await syncTourApi(env, TODAY, mock(() => json(bulk(10))));
    const r = await syncTourApi(env, TODAY, mock(() => json(bulk(1))));
    expect(r).toMatchObject({ removed: 0, skipped: false, removalSkipped: true });
    expect((await row('2005')).source_removed).toBe(0);
  });

  it('decodes &amp; last', () => {
    expect(mapItem({ contentid: '1', title: 't', eventstartdate: '20261220' }, { overview: '&amp;lt;b&amp;gt;' }).description).toBe('&lt;b&gt;');
  });
});

describe('D1 query budget (free plan: 50 queries/invocation)', () => {
  const count = async () => (await env.DB.prepare("SELECT COUNT(*) c FROM events WHERE source='tourapi'").first<any>()).c;

  it('60 new items: all persisted within 45 D1 statements', async () => {
    const c = countingDb(env.DB);
    const r = await syncTourApi({ ...env, DB: c.db }, TODAY, mock(() => json(bulk(60))));
    expect(c.count()).toBeLessThanOrEqual(45);
    expect(r.upserted).toBe(60);
    expect(await count()).toBe(60);
  });

  it('unchanged re-sync of 200 rows stays within budget and flags nothing', async () => {
    for (let i = 0; i < 4; i++) await syncTourApi(env, TODAY, mock(() => json(bulk(200))));
    expect(await count()).toBe(200);
    const c = countingDb(env.DB);
    const r = await syncTourApi({ ...env, DB: c.db }, TODAY, mock(() => json(bulk(200))));
    expect(c.count()).toBeLessThanOrEqual(45);
    expect(r).toMatchObject({ removed: 0, skipped: false });
    expect((await env.DB.prepare("SELECT COUNT(*) c FROM events WHERE source_removed=1").first<any>()).c).toBe(0);
  });

  it('many changed rows: defers the remainder, skips removal that run, finishes next run', async () => {
    await syncTourApi(env, TODAY, mock(() => json(bulk(60))));
    // a row that disappears from the API
    await syncTourApi(env, TODAY, mock(() => json(bulk(60))));
    const changed = bulk(59, { title: '바뀐 행사' }); // 2059 absent
    const c = countingDb(env.DB);
    const r1 = await syncTourApi({ ...env, DB: c.db }, TODAY, mock(() => json(changed)));
    expect(c.count()).toBeLessThanOrEqual(45);
    expect(r1.deferred).toBeGreaterThan(0);
    expect(r1.removed).toBe(0);
    expect((await env.DB.prepare("SELECT COUNT(*) c FROM events WHERE source_removed=1").first<any>()).c).toBe(0);
    for (let i = 0; i < 3; i++) {
      c.reset();
      const r = await syncTourApi({ ...env, DB: c.db }, TODAY, mock(() => json(changed)));
      expect(c.count()).toBeLessThanOrEqual(45);
      if (!r.deferred) break;
    }
    expect((await env.DB.prepare("SELECT COUNT(*) c FROM events WHERE title='바뀐 행사'").first<any>()).c).toBe(59);
    expect((await row('2059')).source_removed).toBe(1);
    expect((await row('2000')).source_removed).toBe(0);
  });
});

describe('transport fallback', () => {
  it('falls back to http when https gets 522, then stays on http', async () => {
    const calls: string[] = [];
    const f = (async (input: any) => {
      const url = String(input);
      calls.push(url);
      if (url.startsWith('https://')) return new Response('', { status: 522 });
      return json(list2);
    }) as typeof fetch;
    const items = await fetchFestivals('k', TODAY, f);
    expect(items).toHaveLength(2);
    expect(calls[0].startsWith('https://apis.data.go.kr/')).toBe(true);
    expect(calls[1].startsWith('http://apis.data.go.kr/')).toBe(true);
    await fetchFestivals('k', TODAY, f);
    expect(calls).toHaveLength(3);
    expect(calls[2].startsWith('http://')).toBe(true);
  });
  it('falls back to http when https throws', async () => {
    const f = (async (input: any) => {
      if (String(input).startsWith('https://')) throw new Error('connect failed');
      return json(list2);
    }) as typeof fetch;
    expect(await fetchFestivals('k', TODAY, f)).toHaveLength(2);
  });
});
