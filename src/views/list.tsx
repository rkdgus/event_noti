import { safeUrl } from './safe-url';
import type { EventRow } from '../db/events';
import { CATEGORIES, REGIONS, WEEKDAY_LABELS } from '../domain/types';
import { Layout } from './layout';

const md = (d: string) => `${Number(d.slice(5, 7))}.${Number(d.slice(8, 10))}`;

export function dateLabel(e: EventRow, next: string | undefined, today: string): string {
  if (e.weekdays) {
    const days = e.weekdays.map((w) => WEEKDAY_LABELS[w]).join(', ');
    return `매주 ${days}` + (next ? ` · 다음 ${md(next)}` : '');
  }
  return e.start_date === e.end_date ? md(e.start_date) : `${md(e.start_date)} ~ ${md(e.end_date)}`;
}

export function isOngoing(e: EventRow, today: string): boolean {
  return !e.weekdays && e.start_date <= today && today <= e.end_date;
}

export type ListQuery = { p: string; from: string; to: string; region?: string; category?: string; custom: boolean };

const PRESETS: [string, string][] = [['today', '오늘'], ['weekend', '이번 주말'], ['month', '이번 달'], ['all', '전체']];

export function ListPage({ rows, q, today }: { rows: (EventRow & { next: string })[]; q: ListQuery; today: string }) {
  const keep = (p: string) => {
    const s = new URLSearchParams({ p });
    if (q.region) s.set('region', q.region);
    if (q.category) s.set('category', q.category);
    return '/?' + s.toString();
  };
  return (
    <Layout title="제주 행사 모아보기">
      <div class="presets">
        {PRESETS.map(([k, label]) => (
          <a class={'btn' + (!q.custom && q.p === k ? ' on' : '')} href={keep(k)}>{label}</a>
        ))}
      </div>
      <form class="filters" method="get" action="/">
        <input type="hidden" name="p" value={q.p} />
        <label>
          <input type="date" name="from" value={q.custom ? q.from : ''} /> ~{' '}
          <input type="date" name="to" value={q.custom ? q.to : ''} />
        </label>
        <label>지역: <select name="region">
          <option value="">전체</option>
          {REGIONS.map((r) => <option value={r} selected={q.region === r}>{r}</option>)}
        </select></label>
        <label>분류: <select name="category">
          <option value="">전체</option>
          {CATEGORIES.map((c) => <option value={c} selected={q.category === c}>{c}</option>)}
        </select></label>
        <button class="btn" type="submit">검색</button>
      </form>
      {rows.length === 0 ? (
        <p class="empty">조건에 맞는 행사가 없어요.</p>
      ) : (
        rows.map((e) => (
          <a class="card" href={`/events/${e.id}`}>
            {safeUrl(e.image_url) ? <img src={safeUrl(e.image_url)!} alt="" loading="lazy" /> : <div class="ph" />}
            <div>
              <h2>
                {e.title}
                {isOngoing(e, today) ? <span class="badge">진행 중</span> : null}
              </h2>
              <div class="meta">{dateLabel(e, e.next, today)}{e.region ? ` · ${e.region}` : ''}</div>
              <div class="meta">{[e.category, e.fee_text].filter(Boolean).join(' · ')}</div>
            </div>
          </a>
        ))
      )}
    </Layout>
  );
}
