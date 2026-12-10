import { Hono } from 'hono';
import type { Env } from '../env';
import { getPublic, listPublic } from '../db/events';
import { nowOf } from '../domain/clock';
import { nextOccurrence, presetRange, todayKst, type Preset } from '../domain/dates';
import { CATEGORIES, REGIONS, type Category, type Region } from '../domain/types';
import { isValidDate } from '../domain/validate';
import { DetailPage } from '../views/detail';
import { ListPage } from '../views/list';

const PRESET_KEYS: Preset[] = ['today', 'weekend', 'month', 'all'];

const validDate = (s: string | undefined): s is string => s !== undefined && isValidDate(s);
const FAR_FUTURE = '9999-12-31';

export const publicRoutes = new Hono<{ Bindings: Env }>();

publicRoutes.get('/', async (c) => {
  const today = todayKst(nowOf(c));
  const qp = c.req.query('p') ?? '';
  const qf = c.req.query('from');
  const qt = c.req.query('to');
  const qr = c.req.query('region') ?? '';
  const qc = c.req.query('category') ?? '';
  const p = (PRESET_KEYS as string[]).includes(qp) ? (qp as Preset) : 'all';
  // Half-filled range: only "from" runs to the far future; only "to" starts today.
  const from = validDate(qf) ? qf : validDate(qt) ? today : undefined;
  const to = validDate(qt) ? qt : validDate(qf) ? FAR_FUTURE : undefined;
  const custom = from !== undefined && to !== undefined && from <= to;
  const range = custom ? { from, to } : presetRange(p, today);
  const region = (REGIONS as readonly string[]).includes(qr) ? (qr as Region) : undefined;
  const category = (CATEGORIES as readonly string[]).includes(qc) ? (qc as Category) : undefined;
  const rows = await listPublic(c.env.DB, { ...range, region, category, today });
  return c.html(<ListPage rows={rows} today={today} q={{ p, from: validDate(qf) ? qf : '', to: validDate(qt) ? qt : '', region, category, custom }} />);
});

publicRoutes.get('/events/:id', async (c) => {
  const id = Number(c.req.param('id'));
  const today = todayKst(nowOf(c));
  const e = Number.isInteger(id) && id > 0 ? await getPublic(c.env.DB, id, today) : null;
  if (!e) return c.text('행사를 찾을 수 없어요.', 404);
  const next = nextOccurrence(e, today) ?? undefined;
  return c.html(<DetailPage e={e} today={today} next={next} />);
});
