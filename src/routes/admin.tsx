import { Hono } from 'hono';
import type { Context } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import type { MiddlewareHandler } from 'hono';
import type { Env } from '../env';
import { safeEqual, signSession, verifySession } from '../services/auth';
import {
  countPending, deleteEvent, getById, insertEvent, listAdmin, listPendingWithDuplicates,
  setSourceRemoved, setStatus, updateEvent, type EventRow,
} from '../db/events';
import { SOURCES, STATUSES, type Source, type Status } from '../domain/types';
import { validateEventForm } from '../domain/validate';
import { ImageError, saveImage } from '../services/images';
import { Dashboard, EventEditPage, EventsPage, PendingPage, RunResultPage, rowToValues } from '../views/admin/pages';
import type { FormValues } from '../views/form';
import { LoginPage } from '../views/admin/login';
import { collectNews } from '../news/collect';
import { syncTourApi } from '../sync/tourapi';
import { todayKst } from '../domain/dates';
import { nowOf } from '../domain/clock';
import { addSource, getItem, listItems, listSources, setItemState, setSourceEnabled } from '../db/news';
import { NewsPage } from '../views/admin/news';

export const admin = new Hono<{ Bindings: Env }>();

const MAX_FAILS = 5;
const PENDING_PAGE_SIZE = 30;
const EVENTS_PAGE_SIZE = 200;
const WINDOW_SECONDS = 900;
const SESSION_SECONDS = 30 * 24 * 3600;

export const requireAdmin: MiddlewareHandler<{ Bindings: Env }> = async (c, next) => {
  const token = getCookie(c, 'sess');
  if (!c.env.SESSION_SECRET || !token || !(await verifySession(c.env.SESSION_SECRET, token))) return c.redirect('/admin/login');
  await next();
};

// CSRF guard for every non-GET request under /admin.
admin.use('*', async (c, next) => {
  const m = c.req.method;
  if (m !== 'GET' && m !== 'HEAD' && m !== 'OPTIONS') {
    const origin = c.req.header('origin');
    const ok = origin
      ? origin === new URL(c.req.url).origin
      : c.req.header('sec-fetch-site') === 'same-origin';
    if (!ok) return c.text('허용되지 않은 요청이에요.', 403);
  }
  await next();
});

admin.use('*', async (c, next) => {
  if (c.req.path === '/admin/login') return next();
  return requireAdmin(c, next);
});

admin.get('/login', (c) => c.html(<LoginPage />));

admin.post('/login', async (c) => {
  if (!c.env.ADMIN_PASSWORD || !c.env.SESSION_SECRET) {
    return c.text('관리자 설정이 완료되지 않았어요.', 503);
  }
  const ip = c.req.header('cf-connecting-ip') ?? 'unknown';
  const key = `login:${ip}`;
  const fails = Number((await c.env.KV.get(key)) ?? '0');
  if (fails >= MAX_FAILS) {
    return c.html(<LoginPage error="로그인 시도가 너무 많아요. 15분 후에 다시 시도해 주세요." />, 429);
  }
  const body = await c.req.parseBody();
  const password = typeof body.password === 'string' ? body.password : '';
  if (!password || !(await safeEqual(password, c.env.ADMIN_PASSWORD))) {
    await c.env.KV.put(key, String(fails + 1), { expirationTtl: WINDOW_SECONDS });
    return c.html(<LoginPage error="비밀번호가 맞지 않아요." />, 401);
  }
  const token = await signSession(c.env.SESSION_SECRET, Date.now() + SESSION_SECONDS * 1000);
  setCookie(c, 'sess', token, {
    httpOnly: true, secure: true, sameSite: 'Lax', path: '/admin', maxAge: SESSION_SECONDS,
  });
  return c.redirect('/admin');
});

admin.post('/logout', (c) => {
  deleteCookie(c, 'sess', { path: '/admin' });
  return c.redirect('/admin/login');
});

type Ctx = Context<{ Bindings: Env }>;

async function readForm(c: Ctx) {
  const body = await c.req.parseBody({ all: true });
  const values: FormValues = {};
  for (const [k, v] of Object.entries(body)) {
    if (typeof v === 'string') values[k] = v;
    else if (Array.isArray(v)) values[k] = v.filter((x): x is string => typeof x === 'string');
  }
  return { body, values };
}

function parseId(c: Ctx): number | null {
  const raw = c.req.param('id') ?? '';
  return /^\d+$/.test(raw) ? Number(raw) : null;
}

async function withEvent(c: Ctx, fn: (e: EventRow) => Response | Promise<Response>) {
  const id = parseId(c);
  const e = id === null ? null : await getById(c.env.DB, id);
  if (!e) return c.text('행사를 찾을 수 없어요.', 404);
  return fn(e);
}

const backTo = (e: EventRow) => (e.status === 'pending' ? '/admin/pending' : '/admin/events');

admin.get('/', async (c) => c.html(<Dashboard pending={await countPending(c.env.DB)} />));

admin.get('/pending', async (c) => {
  const { total, items } = await listPendingWithDuplicates(c.env.DB, PENDING_PAGE_SIZE);
  return c.html(<PendingPage items={items} total={total} />);
});

admin.get('/events', async (c) => {
  const q = c.req.query();
  const source = (SOURCES as readonly string[]).includes(q.source ?? '') ? (q.source as Source) : undefined;
  const status = (STATUSES as readonly string[]).includes(q.status ?? '') ? (q.status as Status) : undefined;
  const removed = q.removed === '1' ? true : undefined;
  const rows = await listAdmin(c.env.DB, { source, status, removed, limit: EVENTS_PAGE_SIZE });
  return c.html(<EventsPage rows={rows} limit={EVENTS_PAGE_SIZE} filter={{ source, status, removed: removed === true }} />);
});

admin.get('/events/new', (c) =>
  c.html(<EventEditPage title="행사 등록" values={{}} errors={{}} action="/admin/events" />));

admin.post('/events', async (c) => {
  const { body, values } = await readForm(c);
  const fail = (errors: Record<string, string>) =>
    c.html(<EventEditPage title="행사 등록" values={values} errors={errors} action="/admin/events" />, 400);
  const parsed = validateEventForm(values);
  if (!parsed.ok) return fail(parsed.errors);
  const up = await uploadImage(c, body.image);
  if (up.error) return fail({ image: up.error });
  await insertEvent(c.env.DB, { ...parsed.value, source: 'admin', status: 'approved', image_url: up.url });
  return c.redirect('/admin/events', 303);
});

admin.get('/events/:id/edit', (c) =>
  withEvent(c, (e) =>
    c.html(<EventEditPage title="행사 수정" values={rowToValues(e)} errors={{}} action={`/admin/events/${e.id}`} event={e} />)));

admin.post('/events/:id', (c) =>
  withEvent(c, async (e) => {
    const { body, values } = await readForm(c);
    const fail = (errors: Record<string, string>) =>
      c.html(<EventEditPage title="행사 수정" values={values} errors={errors} action={`/admin/events/${e.id}`} event={e} />, 400);
    const parsed = validateEventForm(values);
    if (!parsed.ok) return fail(parsed.errors);
    const up = await uploadImage(c, body.image);
    if (up.error) return fail({ image: up.error });
    // undefined keeps the current image, null clears it, a string replaces it.
    const image_url = up.url ?? (values.remove_image === '1' ? null : undefined);
    await updateEvent(c.env.DB, e.id, { ...parsed.value, image_url });
    return c.redirect(backTo(e), 303);
  }));

async function newsPage(c: Ctx, error?: string, status: 200 | 400 = 200) {
  const [sources, items] = await Promise.all([listSources(c.env.DB), listItems(c.env.DB, { limit: 100 })]);
  return c.html(<NewsPage sources={sources} items={items} error={error} />, status);
}

admin.get('/news', (c) => newsPage(c));

admin.post('/news/sources', async (c) => {
  const { values } = await readForm(c);
  const name = (typeof values.name === 'string' ? values.name : '').trim();
  const rss = (typeof values.rss_url === 'string' ? values.rss_url : '').trim();
  if (!name) return newsPage(c, '언론사 이름을 입력해 주세요.', 400);
  if (!/^https?:\/\/[^\s]+$/i.test(rss)) return newsPage(c, 'RSS 주소는 http 또는 https 주소여야 해요.', 400);
  if ((await addSource(c.env.DB, name, rss)) === 'duplicate') return newsPage(c, '이미 등록된 RSS 주소예요.', 400);
  return c.redirect('/admin/news', 303);
});

admin.post('/news/sources/:id/toggle', async (c) => {
  const id = parseId(c);
  const s = id === null ? undefined : (await listSources(c.env.DB)).find((x) => x.id === id);
  if (!s) return c.text('언론사를 찾을 수 없어요.', 404);
  await setSourceEnabled(c.env.DB, s.id, !s.enabled);
  return c.redirect('/admin/news', 303);
});

admin.post('/news/items/:id/convert', async (c) => {
  const id = parseId(c);
  const item = id === null ? null : await getItem(c.env.DB, id);
  if (!item) return c.text('기사를 찾을 수 없어요.', 404);
  if (item.state === 'converted') {
    const ex = await c.env.DB.prepare('SELECT id FROM events WHERE news_item_id = ?').bind(item.id).first<{ id: number }>();
    if (ex) return c.redirect(`/admin/events/${ex.id}/edit`, 303);
  }
  const today = todayKst(nowOf(c));
  const eventId = await insertEvent(c.env.DB, {
    title: (item.title ?? '').trim() || '(제목 없음)', start_date: today, end_date: today, weekdays: null,
    time_text: null, place_name: null, address: null, region: '제주시 동지역', category: '기타',
    fee_text: null, description: null, link_url: item.url, submitter_contact: null,
    source: 'news', status: 'pending', news_item_id: item.id,
  });
  await setItemState(c.env.DB, item.id, 'converted', item.reason);
  return c.redirect(`/admin/events/${eventId}/edit`, 303);
});

// 브라우저(Accept: text/html)에는 결과 페이지, 그 외에는 JSON을 돌려준다.
function runResponse(c: Ctx, title: string, result: object) {
  if ((c.req.header('accept') ?? '').includes('text/html')) return c.html(<RunResultPage title={title} result={result as Record<string, unknown>} />);
  return c.json(result);
}

// 수동 실행은 브라우저 요청이라 오래 걸리면 끊긴다(AI 1건 수 초~수십 초). 2건만 처리하고 나머지는 매시간 자동 실행에 맡긴다.
export const MANUAL_NEWS_EXTRACTIONS = 2;
admin.post('/news/run', async (c) =>
  runResponse(c, '기사 수집 결과', await collectNews(c.env, todayKst(nowOf(c)), { maxExtractions: MANUAL_NEWS_EXTRACTIONS })));

admin.post('/tourapi/run', async (c) => runResponse(c, 'TourAPI 갱신 결과', await syncTourApi(c.env, todayKst(nowOf(c)))));

admin.post('/events/:id/status', (c) =>
  withEvent(c, async (e) => {
    const { values } = await readForm(c);
    const status = values.status;
    if (status !== 'approved' && status !== 'rejected' && status !== 'hidden') return c.text('잘못된 상태예요.', 400);
    await setStatus(c.env.DB, e.id, status);
    return c.redirect(backTo(e), 303);
  }));

admin.post('/events/:id/restore', (c) =>
  withEvent(c, async (e) => {
    await setSourceRemoved(c.env.DB, e.id, false);
    return c.redirect('/admin/events', 303);
  }));

admin.post('/events/:id/delete', (c) =>
  withEvent(c, async (e) => {
    // A deleted TourAPI row would be re-inserted as approved by the next sync.
    if (e.source === 'tourapi') return c.text('자동 수집 행사는 삭제 대신 숨김을 사용해 주세요.', 400);
    await deleteEvent(c.env.DB, e.id);
    return c.redirect(backTo(e), 303);
  }));

async function uploadImage(c: Ctx, img: unknown): Promise<{ url?: string; error?: string }> {
  if (!(img instanceof File) || img.size === 0) return {};
  try {
    return { url: await saveImage(c.env.KV, img) };
  } catch (e) {
    if (e instanceof ImageError) return { error: e.message };
    throw e;
  }
}
