import { Hono } from 'hono';
import type { Env } from '../env';
import { insertEvent } from '../db/events';
import { validateEventForm } from '../domain/validate';
import { ImageError, loadImage, saveImage } from '../services/images';
import { verifyTurnstile } from '../services/turnstile';
import { EventForm, type FormValues } from '../views/form';
import { Layout } from '../views/layout';

export const submitRoutes = new Hono<{ Bindings: Env }>();

const page = (env: Env, values: FormValues, errors: Record<string, string>) => (
  <Layout title="행사 제보하기 - 제주 행사 모아보기">
    <h1>행사 제보하기</h1>
    <EventForm values={values} errors={errors} action="/submit" mode="submit" siteKey={env.TURNSTILE_SITE_KEY} />
  </Layout>
);

submitRoutes.get('/submit', (c) => c.html(page(c.env, {}, {})));

submitRoutes.get('/submit/done', (c) =>
  c.html(
    <Layout title="제보 완료 - 제주 행사 모아보기">
      <p>제보 감사합니다! 검토 후 게시됩니다.</p>
      <p><a href="/">← 목록으로</a></p>
    </Layout>,
  ),
);

submitRoutes.post('/submit', async (c) => {
  const body = await c.req.parseBody({ all: true });
  const values: FormValues = {};
  for (const [k, v] of Object.entries(body)) {
    if (typeof v === 'string') values[k] = v;
    else if (Array.isArray(v)) values[k] = v.filter((x): x is string => typeof x === 'string');
  }
  const fail = (errors: Record<string, string>) => c.html(page(c.env, values, errors), 400);

  const token = typeof body['cf-turnstile-response'] === 'string' ? (body['cf-turnstile-response'] as string) : '';
  const ip = c.req.header('cf-connecting-ip');
  if (!(await verifyTurnstile(c.env.TURNSTILE_SECRET, token, ip))) {
    return fail({ turnstile: '스팸 방지 확인에 실패했어요. 다시 시도해 주세요.' });
  }
  const parsed = validateEventForm(values);
  if (!parsed.ok) return fail(parsed.errors);

  let image_url: string | null = null;
  const img = body.image;
  if (img instanceof File && img.size > 0) {
    try {
      image_url = await saveImage(c.env.KV, img);
    } catch (e) {
      if (e instanceof ImageError) return fail({ image: e.message });
      throw e;
    }
  }
  await insertEvent(c.env.DB, { ...parsed.value, source: 'submission', status: 'pending', image_url });
  return c.redirect('/submit/done', 303);
});

submitRoutes.get('/img/:key', async (c) => {
  const img = await loadImage(c.env.KV, c.req.param('key'));
  if (!img) return c.text('사진을 찾을 수 없어요.', 404);
  return new Response(img.body, {
    headers: {
      'content-type': img.type,
      'cache-control': 'public, max-age=31536000, immutable',
      'x-content-type-options': 'nosniff',
    },
  });
});
