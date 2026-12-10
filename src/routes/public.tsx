import { Hono } from 'hono';
import type { Env } from '../env';
import { getPublic, listPublic } from '../db/events';
import { nowOf } from '../domain/clock';
import { nextOccurrence, presetRange, todayKst, type Preset } from '../domain/dates';
import { CATEGORIES, REGIONS, type Category, type Region } from '../domain/types';
import { DetailPage } from '../views/detail';
import { ListPage } from '../views/list';

const PRESET_KEYS: Preset[] = ['today', 'weekend', 'month', 'all'];

function validDate(s: string | undefined): s is string {
  if (!s || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(s + 'T00:00:00Z');
  return !isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

export const publicRoutes = new Hono<{ Bindings: Env }>();

publicRoutes.get('/', async (c) => {
  const today = todayKst(nowOf(c));
  const qp = c.req.query('p') ?? '';
  const qf = c.req.query('from');
  const qt = c.req.query('to');
  const qr = c.req.query('region') ?? '';
  const qc = c.req.query('category') ?? '';
  const p = (PRESET_KEYS as string[]).includes(qp) ? (qp as Preset) : 'all';
  const custom = validDate(qf) && validDate(qt) && qf <= qt;
  const range = custom ? { from: qf, to: qt } : presetRange(p, today);
  const region = (REGIONS as readonly string[]).includes(qr) ? (qr as Region) : undefined;
  const category = (CATEGORIES as readonly string[]).includes(qc) ? (qc as Category) : undefined;
  const rows = await listPublic(c.env.DB, { ...range, region, category, today });
  return c.html(<ListPage rows={rows} today={today} q={{ p, ...range, region, category, custom }} />);
});

publicRoutes.get('/events/:id', async (c) => {
  const id = Number(c.req.param('id'));
  const today = todayKst(nowOf(c));
  const e = Number.isInteger(id) && id > 0 ? await getPublic(c.env.DB, id, today) : null;
  if (!e) return c.text('행사를 찾을 수 없어요.', 404);
  const next = nextOccurrence(e, today) ?? undefined;
  return c.html(<DetailPage e={e} today={today} next={next} />);
});
