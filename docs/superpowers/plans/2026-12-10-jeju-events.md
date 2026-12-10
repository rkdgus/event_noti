# 제주 행사 모아보기 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build a mobile-first website on Cloudflare that collects Jeju events from TourAPI, operator entries, public submissions and local news articles in one list.

**Architecture:** One Cloudflare Worker (Hono, server-rendered JSX) serves the public pages, the submission form and `/admin`. D1 stores events, news items and news sources; KV stores uploaded images and login rate-limit counters. Two cron triggers run the TourAPI sync (daily) and the news collector (every 3 hours). Pure date and parsing logic lives in small modules with unit tests; D1-backed code is tested with `@cloudflare/vitest-pool-workers`.

**Tech Stack:** TypeScript, Hono 4 (`hono/jsx`), Wrangler 4, D1, KV, Workers AI, Turnstile, Vitest 4 + `@cloudflare/vitest-pool-workers`, `fast-xml-parser`.

**Spec:** `docs/superpowers/specs/2026-12-10-jeju-events-design.md`

## Global Constraints

- All UI text is Korean. No other languages.
- "Today" and every date comparison use **Asia/Seoul (KST, UTC+9)**, never the Worker's UTC clock directly.
- Dates are stored as `YYYY-MM-DD` text. `weekdays` is stored as comma-separated digits `0`–`6` (0 = 일요일) or `NULL` for "every day in range".
- Public pages show only `status = 'approved' AND source_removed = 0 AND end_date >= today(KST)`.
- Regions (exact strings): `제주시 동지역`, `제주시 동부(조천·구좌·우도)`, `제주시 서부(애월·한림·한경·추자)`, `서귀포시 동지역`, `서귀포시 동부(남원·표선·성산)`, `서귀포시 서부(안덕·대정)`.
- Categories (exact strings): `축제`, `공연·전시`, `마켓`, `체험·교육`, `기타`.
- Sources: `tourapi`, `admin`, `submission`, `news`. Statuses: `pending`, `approved`, `rejected`, `hidden`.
- No secret in the repo. Secrets: `TOURAPI_KEY`, `ADMIN_PASSWORD`, `SESSION_SECRET`, `TURNSTILE_SECRET`, optional `ANTHROPIC_API_KEY`.
- Must stay on the Cloudflare free plan: no R2, no paid features.
- News article body text is never stored or shown; only extracted facts, a 1–2 sentence AI summary and the article link.
- `submitter_contact` is never rendered on public pages.
- `link_url` and `image_url` accept only `http:`/`https:` URLs (or internal `/img/...`).

## Review Focus

1. **KST midnight boundary** — at 2026-12-12 00:30 KST (= 2026-12-11 15:30 UTC) "오늘" must be 12-12 (Saturday). Test in Task 2.
2. **Weekly event with no matching weekday in the chosen range** — a 매주 토 market must not appear for "오늘" on a Tuesday, nor in a custom range Mon–Fri. Test in Task 2.
3. **Hostile submission text** — `<script>` in title and `javascript:alert(1)` as link must render escaped / be rejected. Tests in Task 3 and Task 5.
4. **TourAPI quirks** — a single result arrives as an object instead of an array; an invalid key returns an XML error body with HTTP 200. Sync must not crash or mark everything removed. Test in Task 9.
5. **AI returns broken JSON or a past-dated event** — the article becomes `excluded` with a reason; the run continues with the next article. Test in Task 11.

---

## File Structure

```
package.json, tsconfig.json, wrangler.jsonc, vitest.config.ts
migrations/0001_init.sql              schema (events, news_sources, news_items)
src/index.ts                          Hono app + scheduled() dispatcher
src/env.ts                            Env bindings type
src/domain/types.ts                   EventRow, EventInput, constants (regions, categories…)
src/domain/dates.ts                   KST today, occurrence, presets
src/domain/region.ts                  address → region
src/domain/validate.ts                form → EventInput validation
src/db/events.ts                      events repository
src/db/news.ts                        news_sources / news_items repository
src/views/layout.tsx, list.tsx, detail.tsx, form.tsx, admin/*.tsx
src/routes/public.tsx, submit.tsx, admin.tsx
src/services/auth.ts                  signed cookie + login rate limit
src/services/images.ts                KV image put/get
src/services/turnstile.ts             Turnstile verify
src/sync/tourapi.ts                   TourAPI client, mapping, sync
src/news/rss.ts, filter.ts, article.ts, extract.ts, collect.ts
test/*.test.ts(x)                     mirrors src/
```

---

### Task 1: Project scaffold and schema

**Files:**
- Create: `package.json`, `tsconfig.json`, `wrangler.jsonc`, `vitest.config.ts`, `.gitignore`, `migrations/0001_init.sql`, `src/index.ts`, `src/env.ts`
- Test: `test/health.test.ts`

**Interfaces:**
- Produces: `Env` in `src/env.ts` with bindings `DB: D1Database`, `KV: KVNamespace`, `AI: Ai`, vars `TURNSTILE_SITE_KEY: string`, `EXTRACTOR: 'workers-ai' | 'claude'`, `WORKERS_AI_MODEL: string`, and the secrets listed in Global Constraints. `src/index.ts` default-exports `{ fetch: app.fetch, scheduled }`, where `app = new Hono<{ Bindings: Env }>()`.

- [ ] **Step 1:** `npm init`, install `hono fast-xml-parser`, dev `wrangler@4 typescript vitest@^4.1 @cloudflare/vitest-pool-workers @cloudflare/workers-types`. Scripts: `dev`, `test` (`vitest run`), `deploy`, `db:migrate:local`. `.gitignore`: `node_modules`, `.wrangler`, `.dev.vars`.
- [ ] **Step 2:** `wrangler.jsonc`: name `jeju-events`, `compatibility_date` today, `compatibility_flags: ["nodejs_compat"]`, bindings DB (`jeju-events-db`, `migrations_dir: "migrations"`), KV, AI; vars `TURNSTILE_SITE_KEY = "1x00000000000000000000AA"` (Cloudflare's always-pass test key until deploy), `EXTRACTOR = "workers-ai"`; crons `["0 18 * * *", "0 */3 * * *"]` (18:00 UTC = 03:00 KST). Use placeholder IDs for D1/KV; Task 12 fills real ones. `.dev.vars.example` lists the secret names with dummy values (test Turnstile secret `1x0000000000000000000000000000000AA`).
- [ ] **Step 3:** Write `migrations/0001_init.sql`:
  - `events` with all columns from spec §6.2 plus `weekdays TEXT`, `admin_edited INTEGER NOT NULL DEFAULT 0`, `last_seen_at TEXT`, `source_removed INTEGER NOT NULL DEFAULT 0`, `news_item_id INTEGER`; `UNIQUE(source, external_id)`; index on `(status, end_date)`.
  - `news_sources(id, name TEXT NOT NULL, rss_url TEXT NOT NULL UNIQUE, enabled INTEGER NOT NULL DEFAULT 1, last_fetched_at TEXT, last_error TEXT)` seeded with the 7 outlets from spec §6.6 using `https://www.<domain>/rss/allArticle.xml` (jejusori.net, ihalla.com, jejunews.com, headlinejeju.co.kr, jejutoday.com, mediajeju.com, jejudomin.co.kr).
  - `news_items(id, source_id, url TEXT NOT NULL UNIQUE, title, published_at, state TEXT NOT NULL CHECK(state IN ('new','excluded','converted','failed')), reason TEXT, created_at)`.
- [ ] **Step 4:** `vitest.config.ts` using the pool-workers integration per the installed version's README, applying `migrations/` to the test D1 before each file. Write `test/health.test.ts`: `GET /healthz` → 200, body `ok`; and `SELECT count(*) FROM news_sources` → 7.
- [ ] **Step 5:** Run `npm test` → FAIL (no route). Add `GET /healthz` to `src/index.ts`. Run → PASS. `npx tsc --noEmit` → no errors.
- [ ] **Step 6:** Commit `chore: scaffold worker, schema and test setup`.

### Task 2: Date and recurrence logic

**Files:** Create `src/domain/types.ts`, `src/domain/dates.ts`; Test `test/dates.test.ts`

**Interfaces:**
- Produces in `types.ts`: `REGIONS`, `CATEGORIES`, `SOURCES`, `STATUSES` (readonly tuples, exact strings from Global Constraints) and their union types `Region`, `Category`, `Source`, `Status`; `type Weekday = 0|1|2|3|4|5|6`; `WEEKDAY_LABELS = ['일','월','화','수','목','금','토']`.
- Produces in `dates.ts`:
  - `todayKst(now: Date = new Date()): string`
  - `addDays(date: string, n: number): string`, `weekdayOf(date: string): Weekday`
  - `parseWeekdays(s: string | null): Weekday[] | null`, `formatWeekdays(w: Weekday[] | null): string | null` (DB form, sorted, e.g. `"0,6"`)
  - `type Occ = { start_date: string; end_date: string; weekdays: Weekday[] | null }`
  - `occursOn(e: Occ, date: string): boolean`
  - `nextOccurrence(e: Occ, from: string): string | null` (first date ≥ from that `occursOn`, null if none)
  - `occursInRange(e: Occ, from: string, to: string): boolean`
  - `type Preset = 'today' | 'weekend' | 'month' | 'all'`
  - `presetRange(p: Preset, today: string): { from: string; to: string }` — weekend: the coming Sat–Sun (if today is Sun, today only; Sat → Sat–Sun); month: today → last day of month; all: today → `9999-12-31`.

- [ ] **Step 1: Write failing tests** (`test/dates.test.ts`), including:
  - `todayKst(new Date('2026-12-11T15:30:00Z'))` → `'2026-12-12'`; `todayKst(new Date('2026-12-11T14:59:00Z'))` → `'2026-12-11'`.
  - `weekdayOf('2026-12-12')` → `6`.
  - market `{start:'2026-01-01', end:'2026-12-31', weekdays:[6]}`: `occursOn(m,'2026-12-15')` false, `occursOn(m,'2026-12-12')` true, `nextOccurrence(m,'2026-12-14')` → `'2026-12-19'`, `nextOccurrence(m,'2026-12-27')` → `null`, `occursInRange(m,'2026-12-14','2026-12-18')` false.
  - non-recurring `{start:'2026-12-01', end:'2026-12-20', weekdays:null}`: `nextOccurrence(e,'2026-12-10')` → `'2026-12-10'`; `occursInRange(e,'2026-12-21','2026-12-31')` false.
  - `presetRange('weekend','2026-12-10')` → `{from:'2026-12-12',to:'2026-12-13'}`; `presetRange('weekend','2026-12-13')` → `{from:'2026-12-13',to:'2026-12-13'}`; `presetRange('month','2026-12-10')` → to `'2026-12-31'`.
  - `parseWeekdays('6,0')` → `[0,6]`; `parseWeekdays('')` → `null`; `formatWeekdays([6,0])` → `'0,6'`.
- [ ] **Step 2:** `npm test -- dates` → FAIL.
- [ ] **Step 3:** Implement. Do date arithmetic on `YYYY-MM-DD` via `Date.UTC` so the host time zone never matters; `todayKst` adds 9 h to the epoch and reads UTC fields. `nextOccurrence` loops at most 7 days past `max(from, start_date)` for recurring events.
- [ ] **Step 4:** `npm test -- dates` → PASS.
- [ ] **Step 5:** Commit `feat: KST dates and weekly recurrence`.

### Task 3: Region classification and form validation

**Files:** Create `src/domain/region.ts`, `src/domain/validate.ts`; Test `test/region.test.ts`, `test/validate.test.ts`

**Interfaces:**
- Produces: `classifyRegion(address: string | null): Region | null` — uses 읍·면 names (조천, 구좌, 우도 → 제주시 동부; 애월, 한림, 한경, 추자 → 제주시 서부; 남원, 표선, 성산 → 서귀포시 동부; 안덕, 대정 → 서귀포시 서부); otherwise `서귀포` → `서귀포시 동지역`, `제주시`/`제주특별자치도 제주` → `제주시 동지역`; else `null`.
- Produces: `type EventInput = { title; start_date; end_date; weekdays: Weekday[]|null; time_text; place_name; address; region: Region; category: Category; fee_text; description; link_url; submitter_contact }` (optional text fields are `string | null`), and `validateEventForm(form: Record<string,string|string[]|undefined>): { ok: true; value: EventInput } | { ok: false; errors: Record<string,string> }`. Form field names equal the EventInput keys; `weekdays` arrives as repeated checkbox values `'0'..'6'`.

- [ ] **Step 1: Failing tests:**
  - `classifyRegion('제주특별자치도 제주시 애월읍 애월해안로 1')` → `'제주시 서부(애월·한림·한경·추자)'`; `'제주특별자치도 서귀포시 성산읍 …'` → `'서귀포시 동부(남원·표선·성산)'`; `'제주특별자치도 서귀포시 중앙로 1'` → `'서귀포시 동지역'`; `'제주시 연동 1'` → `'제주시 동지역'`; `'서울시 …'` → `null`.
  - validate: missing title → `errors.title === '행사명을 입력해 주세요.'`; `end_date < start_date` → `errors.end_date === '종료일이 시작일보다 빠릅니다.'`; empty end_date → equals start_date; `link_url: 'javascript:alert(1)'` → `errors.link_url === 'http:// 또는 https:// 로 시작하는 주소를 입력해 주세요.'`; region not in REGIONS → error; `weekdays: ['6','0']` → `[0,6]`; title longer than 200 chars → error; trims whitespace; empty optional strings → `null`.
- [ ] **Step 2:** Run → FAIL. **Step 3:** Implement. **Step 4:** Run → PASS.
- [ ] **Step 5:** Commit `feat: region classification and event form validation`.

### Task 4: Events repository

**Files:** Create `src/db/events.ts`; Test `test/db-events.test.ts`

**Interfaces:**
- Consumes: `EventInput`, `Occ` helpers, `todayKst`.
- Produces `EventRow` (all columns; `weekdays` parsed to `Weekday[] | null`) and:
  - `listPublic(db, f: { from: string; to: string; region?: Region; category?: Category; today: string }): Promise<(EventRow & { next: string })[]>` — SQL filters status/removed/end_date/region/category; JS keeps rows where `occursInRange`, sets `next = nextOccurrence(e, max(from,today))`, sorts by `next`, then title.
  - `getPublic(db, id: number, today: string): Promise<EventRow | null>` (same visibility rule)
  - `getById(db, id)`, `insertEvent(db, input: EventInput & { source: Source; status: Status; image_url?: string|null; external_id?: string|null; news_item_id?: number|null }): Promise<number>`
  - `updateEvent(db, id, input: EventInput & { image_url?: string|null }): Promise<void>` — sets `admin_edited = 1` when the row's source is `tourapi`.
  - `setStatus(db, id, status: Status)`, `setSourceRemoved(db, id, removed: boolean)`, `deleteEvent(db, id)`
  - `listAdmin(db, f: { status?: Status; source?: Source; removed?: boolean })`, `countPending(db): Promise<number>`
  - `findPossibleDuplicates(db, e: { id: number; title: string; start_date: string; end_date: string }): Promise<EventRow[]>` — other non-rejected rows whose date range overlaps and whose normalized title (spaces and punctuation removed, also stripping leading `제N회`) shares a substring of ≥ 4 chars with this one.

- [ ] **Step 1: Failing tests** against the test D1:
  - pending, rejected, hidden, removed and ended (end_date < today) rows never appear in `listPublic`; approved current one does.
  - weekly 토 market and a one-off event: `listPublic` with today `2026-12-15` (화), preset today → only events occurring that day; sort order uses `next`.
  - `updateEvent` on a `tourapi` row sets `admin_edited = 1`; on an `admin` row leaves it 0.
  - `findPossibleDuplicates` matches `'제20회 탐라문화제'` with `'탐라문화제 개막'` when dates overlap, not when they don't.
- [ ] **Step 2:** Run → FAIL. **Step 3:** Implement with prepared statements only. **Step 4:** Run → PASS.
- [ ] **Step 5:** Commit `feat: events repository`.

### Task 5: Public list and detail pages

**Files:** Create `src/views/layout.tsx`, `src/views/list.tsx`, `src/views/detail.tsx`, `src/routes/public.tsx`; Modify `src/index.ts`; Test `test/public.test.ts`

**Interfaces:**
- Consumes: `listPublic`, `getPublic`, `presetRange`, `todayKst`, `WEEKDAY_LABELS`.
- Produces routes: `GET /?p=today|weekend|month|all&from=&to=&region=&category=` (default `p=all`; `from`/`to` override the preset when both are valid dates) and `GET /events/:id`; `Layout({ title, children })` component reused by later views.

- [ ] **Step 1: Failing tests** (seed rows, call `app.request`):
  - `/` lists an approved event title and not a pending one.
  - `/?p=today` with fake time on a Tuesday excludes a 토 market (inject clock: route reads `c.get('now') ?? new Date()`; tests set it via middleware).
  - list item for weekly market contains `매주 토 · 다음 12.19`; a one-off in progress contains `진행 중`.
  - `/events/:id` for an event titled `<script>alert(1)</script>` contains `&lt;script&gt;`, never `<script>alert`.
  - `/events/:id` never contains the `submitter_contact` value; pending id → 404.
  - detail contains links `https://map.kakao.com/?q=` and `https://map.naver.com/p/search/` with the URL-encoded place/address.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement per spec §6.3 sketch: header with `제주 행사 모아보기` and `[제보하기]` link, preset buttons, date inputs, region/category `<select>` in a GET form (works without JS), cards with image, `M.D ~ M.D` or `매주 X · 다음 M.D`, region, category, fee. Mobile-first CSS inline in layout (single column, max-width ~640px). Empty state: `조건에 맞는 행사가 없어요.`
- [ ] **Step 4:** Run → PASS.
- [ ] **Step 5:** Commit `feat: public event list and detail pages`.

### Task 6: Images, Turnstile and public submission

**Files:** Create `src/services/images.ts`, `src/services/turnstile.ts`, `src/views/form.tsx`, `src/routes/submit.tsx`; Test `test/submit.test.ts`

**Interfaces:**
- Produces: `saveImage(kv, file: File): Promise<string>` — accepts `image/jpeg|png|webp`, ≤ 5 MB, stores under `img/<uuid>` with content type in metadata, returns `/img/<uuid>`; throws `ImageError` with Korean message otherwise. Route `GET /img/:key` serves it with `Cache-Control: public, max-age=31536000, immutable`.
- Produces: `verifyTurnstile(secret: string, token: string, ip?: string): Promise<boolean>` (POST to `https://challenges.cloudflare.com/turnstile/v0/siteverify`).
- Produces: `EventForm({ values, errors, action, mode: 'submit' | 'admin' })` view — all EventInput fields, weekday checkboxes, image input; `mode='submit'` adds Turnstile widget and contact field help `연락처는 운영자만 볼 수 있어요.`. Client-side JS in the form shrinks images to max 1600 px long edge before upload (canvas → JPEG 0.85); server limit still applies.
- Routes: `GET /submit`, `POST /submit` (multipart) → insert with `source='submission'`, `status='pending'`, then 303 to `/submit/done` showing `제보 감사합니다! 검토 후 게시됩니다.`

- [ ] **Step 1: Failing tests** (mock `fetch` for siteverify):
  - valid POST with passing Turnstile → 303, row exists with status `pending`, not visible on `/`.
  - failing Turnstile → 400, form re-rendered with entered title preserved and message `스팸 방지 확인에 실패했어요. 다시 시도해 주세요.`; no row.
  - validation error → 400 with field error text from Task 3 and values preserved.
  - 6 MB image → 400 `사진은 5MB 이하만 올릴 수 있어요.`; `image/gif`… → 400.
  - uploaded image is retrievable at returned `/img/...` with its content type.
- [ ] **Step 2:** Run → FAIL. **Step 3:** Implement. **Step 4:** Run → PASS.
- [ ] **Step 5:** Commit `feat: public submission with turnstile and image upload`.

### Task 7: Admin authentication

**Files:** Create `src/services/auth.ts`, `src/views/admin/login.tsx`; Modify `src/routes/admin.tsx` (create); Test `test/auth.test.ts`

**Interfaces:**
- Produces: `signSession(secret: string, expiresAt: number): Promise<string>`, `verifySession(secret: string, token: string, now?: number): Promise<boolean>` (HMAC-SHA256 via WebCrypto, token `expiresAt.signature`); `requireAdmin` Hono middleware redirecting to `/admin/login`; cookie `sess`, `HttpOnly; Secure; SameSite=Lax; Path=/admin`, 30 days.
- Login rate limit: KV key `login:<ip>`, max 5 failures per 15 min (TTL 900 s) → 429 `로그인 시도가 너무 많아요. 15분 후에 다시 시도해 주세요.` Password compared in constant time.
- All admin POST routes check `Origin` matches request host (CSRF guard).

- [ ] **Step 1: Failing tests:** `/admin` without cookie → 302 `/admin/login`; wrong password → 401 `비밀번호가 맞지 않아요.`; 6th wrong attempt → 429; correct → 302 `/admin` with `sess` cookie; tampered or expired token → redirect; admin POST with foreign `Origin` → 403.
- [ ] **Step 2:** Run → FAIL. **Step 3:** Implement. **Step 4:** Run → PASS.
- [ ] **Step 5:** Commit `feat: admin login`.

### Task 8: Admin screens

**Files:** Create `src/views/admin/*.tsx`; Modify `src/routes/admin.tsx`; Test `test/admin.test.ts`

**Interfaces:**
- Consumes: events repository, `EventForm` (mode `admin`), `saveImage`, `findPossibleDuplicates`.
- Routes (all behind `requireAdmin`):
  - `GET /admin` — dashboard: `승인 대기 N건` + links.
  - `GET /admin/pending` — pending items, each showing source (`제보`/`기사`), original article link for news, submitter contact, and `중복 가능성: <title>` links when duplicates exist.
  - `GET /admin/events?source=&status=&removed=1` — all events; TourAPI rows show `출처에서 사라짐` badge when removed.
  - `GET /admin/events/new`, `POST /admin/events` → `source='admin'`, `status='approved'`.
  - `GET /admin/events/:id/edit`, `POST /admin/events/:id` → `updateEvent`.
  - `POST /admin/events/:id/status` with `status=approved|rejected|hidden` (approve may also carry edited fields: the pending view's “수정 후 승인” goes through edit page then status).
  - `POST /admin/events/:id/restore` → `setSourceRemoved(false)`; `POST /admin/events/:id/delete`.
- Produces: `src/routes/admin.tsx` exports `admin` Hono sub-app mounted at `/admin`; Task 10 adds source routes to it.

- [ ] **Step 1: Failing tests** (authenticated via signed cookie helper): dashboard shows `승인 대기 2건`; approving makes the event appear on `/`; rejecting keeps it hidden; editing a `tourapi` event sets `admin_edited=1`; hide/restore toggles public visibility; pending list shows duplicate hint; pending list shows submitter contact.
- [ ] **Step 2:** Run → FAIL. **Step 3:** Implement. **Step 4:** Run → PASS.
- [ ] **Step 5:** Commit `feat: admin event management and review queue`.

### Task 9: TourAPI sync

**Files:** Create `src/sync/tourapi.ts`; Modify `src/index.ts` (`scheduled` dispatch on `event.cron === '0 18 * * *'`); Test `test/tourapi.test.ts`, fixtures `test/fixtures/tourapi-*.json|xml`

**Interfaces:**
- Produces: `fetchFestivals(key: string, today: string, fetchFn = fetch): Promise<TourItem[]>`, `mapItem(item: TourItem, detail?: TourDetail): EventInput & { external_id: string; image_url: string | null }`, `syncTourApi(env: Env, today: string, fetchFn = fetch): Promise<{ upserted: number; removed: number; skipped: boolean }>`.
- Uses KorService2 (`https://apis.data.go.kr/B551011/KorService2/searchFestival2`, `_type=json`, `MobileOS=ETC`, `MobileApp=JejuEvents`, `eventStartDate=<today YYYYMMDD>`, Jeju region filter, `numOfRows=100`, paginate). **Before coding, check the current KorService2 guide on data.go.kr** for the Jeju filter parameter (`areaCode=39` vs the newer legal-district code) and field names, and record what you used in a comment. Detail calls (`detailCommon2` overview/homepage, `detailIntro2` playtime/usetimefestival/eventplace) fill description, time_text, fee_text, place_name; cap detail calls to new or changed items to stay within the daily quota.
- Mapping: `category='축제'`, `region = classifyRegion(addr1) ?? '제주시 동지역'`, dates `YYYYMMDD` → `YYYY-MM-DD`, strip HTML tags from overview, homepage → first `href` URL.
- Upsert rule: new → insert `approved`; existing with `admin_edited=0` → update content fields; existing with `admin_edited=1` → only `last_seen_at`. Never change `status`. Set `last_seen_at`, `source_removed=0` on every seen row.
- Removal: after a **complete successful** fetch, rows with `source='tourapi'`, `end_date >= today`, not seen this run → `source_removed=1`. If any page fails or the body is an error, return `skipped: true` and touch nothing.
- Missing `TOURAPI_KEY` → log and return `skipped: true`.

- [ ] **Step 1: Failing tests** with fixtures: two-item list maps correctly; single-item response where `items.item` is an object works; XML error body with HTTP 200 → `skipped: true`, no rows changed; previously synced row absent from a full fetch → `source_removed=1`; `admin_edited` row keeps its edited category after sync; `hidden` row stays hidden.
- [ ] **Step 2:** Run → FAIL. **Step 3:** Implement. **Step 4:** Run → PASS.
- [ ] **Step 5:** Commit `feat: daily TourAPI sync`.

### Task 10: News RSS fetch, keyword filter and sources admin

**Files:** Create `src/news/rss.ts`, `src/news/filter.ts`, `src/db/news.ts`, `src/views/admin/news.tsx`; Modify `src/routes/admin.tsx`; Test `test/rss.test.ts`, `test/news-admin.test.ts`, fixture `test/fixtures/rss.xml`

**Interfaces:**
- Produces: `parseRss(xml: string): { title: string; url: string; published_at: string | null; summary: string }[]` (via `fast-xml-parser`, handles CDATA and single `<item>`); `looksLikeEvent(title: string, summary: string): boolean` with keyword list `축제, 공연, 전시, 마켓, 플리마켓, 장터, 체험, 개최, 열린다, 연다, 개막, 페스티벌, 콘서트, 음악회, 행사` and exclusion words `폐막, 성료, 마무리, 결과` only when no future-tense word (`열린다, 연다, 개최한다, 예정`) is present.
- Produces in `db/news.ts`: `listSources`, `addSource(name, rss_url)`, `setSourceEnabled(id, enabled)`, `recordFetch(id, error: string | null)`, `insertNewsItem(...) → id | null` (null when URL exists), `setItemState(id, state, reason?)`, `listItems(f: { state?; limit })`.
- Admin routes: `GET /admin/news` (sources with last fetch/error + recent items by state with reasons), `POST /admin/news/sources`, `POST /admin/news/sources/:id/toggle`, `POST /admin/news/items/:id/convert` → creates empty-ish pending `news` event prefilled with article title and link, redirects to its edit page.

- [ ] **Step 1: Failing tests:** fixture RSS parses N items with URLs; `looksLikeEvent('애월서 주말 플리마켓 열린다','')` true, `('제주도의회 예산 심사','')` false, `('탐라문화제 성료','')` false; admin can add/toggle a source; convert creates a pending event linked to the item and sets item state `converted`.
- [ ] **Step 2:** Run → FAIL. **Step 3:** Implement. **Step 4:** Run → PASS.
- [ ] **Step 5:** Commit `feat: news sources, RSS parsing and keyword filter`.

### Task 11: AI extraction and news collector

**Files:** Create `src/news/article.ts`, `src/news/extract.ts`, `src/news/collect.ts`; Modify `src/index.ts` (cron `0 */3 * * *`); Test `test/extract.test.ts`, `test/collect.test.ts`

**Interfaces:**
- Produces: `articleText(html: string): string` — main text via `HTMLRewriter` on common article containers (`#article-view-content-div`, `article`, fallback `body`), scripts/styles removed, truncated to 6000 chars. Used only in memory.
- Produces: `interface Extractor { extract(a: { title: string; text: string; published_at: string | null; today: string }): Promise<Extracted> }`, `type Extracted = { is_event: false; reason: string } | { is_event: true; title; start_date; end_date; weekdays: Weekday[] | null; time_text; place_name; address; region: Region | null; category: Category; fee_text; summary: string }`; `makeExtractor(env: Env): Extractor` picks `WorkersAiExtractor` (`env.AI.run(env.WORKERS_AI_MODEL, …)`) or `ClaudeExtractor` (Messages API, model `claude-haiku-5-5`, key `ANTHROPIC_API_KEY`) by `env.EXTRACTOR`. Both share one Korean prompt and one `parseExtracted(raw: string, today: string): Extracted` that pulls the first JSON object, validates enums/dates, and returns `is_event:false` with a reason on any problem.
- Produces: `collectNews(env: Env, today: string, deps = { fetchFn: fetch, extractor: makeExtractor(env) }): Promise<{ fetched; candidates; created; excluded; failed }>` — per enabled source: fetch RSS (record error, continue on failure), insert new items, keyword-filter (non-matching → `excluded`, reason `키워드 없음`), fetch article, extract; `is_event` with `end_date >= today` → `insertEvent` (`source='news'`, `status='pending'`, `link_url` = article URL, `description` = summary, `region` fallback `classifyRegion(address) ?? '제주시 동지역'`, `news_item_id`) and state `converted`; else `excluded` with reason (`행사 아님`, `날짜 없음`, `이미 끝난 행사`); thrown errors → `failed`. Max 20 extractions per run (rest stay `new` for next run).

- [ ] **Step 1: Failing tests** (fake extractor and fetch):
  - `parseExtracted` with prose around JSON works; invalid JSON → `is_event:false`, reason `AI 응답 해석 실패`; missing start_date → reason `날짜 없음`; end_date before today → reason `이미 끝난 행사`; unknown category → `기타`.
  - `collectNews` end-to-end with fixture RSS: one event article becomes a pending `news` event with the article link and no article body stored anywhere; one non-event becomes `excluded`; one source returning 500 records `last_error` and others still run; re-running creates no duplicates.
  - extractor throwing → item `failed`, run continues.
- [ ] **Step 2:** Run → FAIL. **Step 3:** Implement. Prompt asks for JSON only, Korean values, dates as `YYYY-MM-DD` resolved against the article's publish date, weekdays as digits, and `is_event:false` for reviews of finished events.
- [ ] **Step 4:** Run → PASS.
- [ ] **Step 5:** Pick `WORKERS_AI_MODEL`: with `wrangler dev --remote` (after Task 12 resources exist) or a short script, run 5 real Jeju event articles through 2–3 current instruction models in the Workers AI catalog; choose the one with correct dates on most; set it in `wrangler.jsonc` and note results in a comment. If not doable before deploy, default to the largest current Llama instruct model and revisit.
- [ ] **Step 6:** Commit `feat: AI news extraction and collector`.

### Task 12: Deploy

**Files:** Modify `wrangler.jsonc` (real IDs, real Turnstile site key); Create `README.md` (Korean: what it is, local dev, secrets, how to switch to Claude: `wrangler secret put ANTHROPIC_API_KEY` + `EXTRACTOR="claude"`).

- [ ] **Step 1:** Using the Cloudflare API (credentials are injected for `api.cloudflare.com`; give wrangler a dummy `CLOUDFLARE_API_TOKEN` and the account ID from `GET /accounts`): create D1 `jeju-events-db`, KV namespace, Turnstile widget for the `workers.dev` hostname; put IDs into `wrangler.jsonc`.
- [ ] **Step 2:** `wrangler d1 migrations apply jeju-events-db --remote`; set secrets `ADMIN_PASSWORD` (generate a strong random one and tell the user once), `SESSION_SECRET` (random 32 bytes), `TURNSTILE_SECRET`. Skip `TOURAPI_KEY` until the user has it.
- [ ] **Step 3:** `wrangler deploy`. Verify: `/healthz` → `ok`; `/` renders; submit a test event, approve it in `/admin`, see it on `/`, then delete it.
- [ ] **Step 4:** Trigger news collection once (`wrangler` scheduled test or a temporary admin-only `POST /admin/news/run`, kept for manual runs) and confirm which of the 7 RSS feeds work; disable broken ones and report them.
- [ ] **Step 5:** Commit `chore: deploy config and README`, push.
- [ ] **Step 6 (when the user has the TourAPI key):** the key must never pass through chat. Guide the user to add it themselves as secret `TOURAPI_KEY` in the Cloudflare dashboard (Workers & Pages → jeju-events → Settings → Variables and Secrets). Then trigger the sync once (admin-only `POST /admin/tourapi/run`, added alongside the news manual-run route) and confirm events appear.
