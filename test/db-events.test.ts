import { env } from 'cloudflare:workers';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  findPossibleDuplicates, getById, getPublic, insertEvent, listPublic, updateEvent,
} from '../src/db/events';
import { presetRange } from '../src/domain/dates';
import type { EventInput } from '../src/domain/validate';

const base: EventInput = {
  title: '행사', start_date: '2026-12-01', end_date: '2026-12-31', weekdays: null,
  time_text: null, place_name: null, address: null, region: '제주시 동지역', category: '기타',
  fee_text: null, description: null, link_url: null, submitter_contact: null,
};
const ins = (o: Partial<EventInput> & { source?: any; status?: any } = {}) =>
  insertEvent(env.DB, { ...base, source: 'admin', status: 'approved', ...o });

beforeEach(async () => {
  await env.DB.prepare('DELETE FROM events').run();
});

describe('listPublic', () => {
  it('hides pending/rejected/hidden/removed/ended rows', async () => {
    await ins({ title: 'ok' });
    await ins({ title: 'pending', status: 'pending' });
    await ins({ title: 'rejected', status: 'rejected' });
    await ins({ title: 'hidden', status: 'hidden' });
    const rid = await ins({ title: 'removed' });
    await env.DB.prepare('UPDATE events SET source_removed = 1 WHERE id = ?').bind(rid).run();
    await ins({ title: 'ended', start_date: '2026-11-01', end_date: '2026-12-10' });
    const today = '2026-12-15';
    const rows = await listPublic(env.DB, { ...presetRange('all', today), today });
    expect(rows.map((r) => r.title)).toEqual(['ok']);
    expect(await getPublic(env.DB, rid, today)).toBeNull();
  });

  it('weekly Saturday market only on matching days; sorted by next then title', async () => {
    const today = '2026-12-15'; // Tuesday
    await ins({ title: '토요장터', weekdays: [6] });
    await ins({ title: '하루행사', start_date: '2026-12-15', end_date: '2026-12-15' });
    const t = await listPublic(env.DB, { ...presetRange('today', today), today });
    expect(t.map((r) => r.title)).toEqual(['하루행사']);
    const all = await listPublic(env.DB, { ...presetRange('all', today), today });
    expect(all.map((r) => [r.title, r.next])).toEqual([
      ['하루행사', '2026-12-15'],
      ['토요장터', '2026-12-19'],
    ]);
    expect(all[1].weekdays).toEqual([6]);
  });

  it('filters by region and category', async () => {
    const today = '2026-12-15';
    await ins({ title: 'a', category: '마켓' });
    await ins({ title: 'b', region: '서귀포시 동지역' });
    const r = { ...presetRange('all', today), today };
    expect((await listPublic(env.DB, { ...r, category: '마켓' })).map((x) => x.title)).toEqual(['a']);
    expect((await listPublic(env.DB, { ...r, region: '서귀포시 동지역' })).map((x) => x.title)).toEqual(['b']);
  });
});

describe('updateEvent', () => {
  it('sets admin_edited for tourapi rows only', async () => {
    const t = await ins({ source: 'tourapi' });
    const a = await ins({ source: 'admin' });
    await updateEvent(env.DB, t, { ...base, title: '수정' });
    await updateEvent(env.DB, a, { ...base, title: '수정' });
    expect((await getById(env.DB, t))?.admin_edited).toBe(1);
    expect((await getById(env.DB, a))?.admin_edited).toBe(0);
    expect((await getById(env.DB, a))?.title).toBe('수정');
  });
});

describe('findPossibleDuplicates', () => {
  it('matches overlapping dates with shared title substring', async () => {
    const id = await ins({ title: '제20회 탐라문화제', start_date: '2026-12-10', end_date: '2026-12-12' });
    const me = { id: 0, title: '탐라문화제 개막', start_date: '2026-12-11', end_date: '2026-12-11' };
    expect((await findPossibleDuplicates(env.DB, me)).map((r) => r.id)).toEqual([id]);
    const far = { ...me, start_date: '2026-12-20', end_date: '2026-12-21' };
    expect(await findPossibleDuplicates(env.DB, far)).toEqual([]);
  });
});

describe('updateEvent image semantics', () => {
  it('undefined keeps, string sets, null clears', async () => {
    const id = await ins({ image_url: '/img/a' } as any);
    await updateEvent(env.DB, id, { ...base, title: 'x' });
    expect((await getById(env.DB, id))!.image_url).toBe('/img/a');
    await updateEvent(env.DB, id, { ...base, image_url: '/img/b' });
    expect((await getById(env.DB, id))!.image_url).toBe('/img/b');
    await updateEvent(env.DB, id, { ...base, image_url: null });
    expect((await getById(env.DB, id))!.image_url).toBeNull();
  });
});
