import type { EventRow } from '../../db/events';
import { WEEKDAY_LABELS } from '../../domain/types';
import { EventForm, type FormValues } from '../form';
import { Layout } from '../layout';
import { safeUrl } from '../safe-url';

const T = (s: string) => `${s} - 관리자 - 제주 행사 모아보기`;
const SOURCE_LABEL: Record<string, string> = { submission: '제보', news: '기사', tourapi: 'TourAPI', admin: '관리자' };
const STATUS_LABEL: Record<string, string> = { pending: '승인 대기', approved: '게시 중', rejected: '거절됨', hidden: '숨김' };

export function rowToValues(e: EventRow): FormValues {
  return {
    title: e.title, start_date: e.start_date, end_date: e.end_date,
    weekdays: (e.weekdays ?? []).map(String),
    time_text: e.time_text ?? '', place_name: e.place_name ?? '', address: e.address ?? '',
    region: e.region ?? '', category: e.category ?? '', fee_text: e.fee_text ?? '',
    description: e.description ?? '', link_url: e.link_url ?? '', submitter_contact: e.submitter_contact ?? '',
  };
}

function PostButton({ action, label, fields, confirm }: {
  action: string; label: string; fields?: Record<string, string>; confirm?: string;
}) {
  return (
    <form method="post" action={action} style="display:inline" onsubmit={confirm ? `return confirm('${confirm}')` : undefined}>
      {Object.entries(fields ?? {}).map(([k, v]) => <input type="hidden" name={k} value={v} />)}
      <button class="btn" type="submit">{label}</button>
    </form>
  );
}

export function Dashboard({ pending }: { pending: number }) {
  return (
    <Layout title={T('관리자')}>
      <h1>관리자</h1>
      <p><a href="/admin/pending"><strong>승인 대기 {pending}건</strong></a></p>
      <ul>
        <li><a href="/admin/pending">승인 대기 목록</a></li>
        <li><a href="/admin/events">전체 행사 목록</a></li>
        <li><a href="/admin/events/new">행사 등록</a></li>
        <li><a href="/admin/news">언론사 관리</a></li>
      </ul>
      <p>
        <PostButton action="/admin/news/run" label="지금 기사 수집" />{' '}
        <PostButton action="/admin/tourapi/run" label="지금 TourAPI 갱신" />
      </p>
      <form method="post" action="/admin/logout"><button class="btn" type="submit">로그아웃</button></form>
    </Layout>
  );
}

export function RunResultPage({ title, result }: { title: string; result: Record<string, unknown> }) {
  return (
    <Layout title={T(title)}>
      <p><a href="/admin">← 관리자 홈</a></p>
      <h1>{title}</h1>
      <ul>
        {Object.entries(result).map(([k, v]) => <li>{k}: {typeof v === 'object' ? JSON.stringify(v) : String(v)}</li>)}
      </ul>
    </Layout>
  );
}

export function PendingPage({ items, total }: { items: { e: EventRow; dups: EventRow[] }[]; total: number }) {
  return (
    <Layout title={T('승인 대기')}>
      <p><a href="/admin">← 관리자 홈</a></p>
      <h1>승인 대기 {total}건</h1>
      {total > items.length ? <p class="meta">승인 대기 {total}건 중 {items.length}건 표시</p> : null}
      {items.length === 0 ? <p class="empty">대기 중인 항목이 없어요.</p> : null}
      {items.map(({ e, dups }) => {
        const link = safeUrl(e.link_url);
        return (
          <section class="card" style="display:block">
            <h2>{e.title}<span class="badge">{SOURCE_LABEL[e.source] ?? e.source}</span></h2>
            <div class="meta">
              {e.start_date} ~ {e.end_date}
              {e.weekdays?.length ? ` (매주 ${e.weekdays.map((w) => WEEKDAY_LABELS[w]).join(', ')})` : ''}
              {e.place_name ? ` · ${e.place_name}` : ''}
            </div>
            {e.description ? <p>{e.description}</p> : null}
            {e.source === 'news' && link ? <p><a href={link} target="_blank" rel="noopener noreferrer">원문 기사</a></p> : null}
            {e.submitter_contact ? <p class="meta">연락처: {e.submitter_contact}</p> : null}
            {dups.map((d) => <p class="meta" style="color:#b60">중복 가능성: <a href={`/admin/events/${d.id}/edit`}>{d.title}</a></p>)}
            <p>
              <a class="btn" href={`/admin/events/${e.id}/edit`}>수정 후 승인</a>{' '}
              <PostButton action={`/admin/events/${e.id}/status`} label="승인" fields={{ status: 'approved' }} />{' '}
              <PostButton action={`/admin/events/${e.id}/status`} label="거절" fields={{ status: 'rejected' }} />
            </p>
          </section>
        );
      })}
    </Layout>
  );
}

export function EventsPage({ rows, limit, filter }: {
  rows: EventRow[]; limit: number; filter: { source?: string; status?: string; removed?: boolean };
}) {
  const opt = (name: string, items: [string, string][], cur?: string) => (
    <select name={name}>
      <option value="">{name === 'source' ? '전체 출처' : '전체 상태'}</option>
      {items.map(([v, l]) => <option value={v} selected={cur === v}>{l}</option>)}
    </select>
  );
  return (
    <Layout title={T('전체 행사')}>
      <p><a href="/admin">← 관리자 홈</a></p>
      <h1>전체 행사 {rows.length}건</h1>
      {rows.length >= limit ? <p class="meta">최근 등록된 {limit}건만 표시해요.</p> : null}
      <form class="filters" method="get" action="/admin/events">
        {opt('source', Object.entries(SOURCE_LABEL), filter.source)}
        {opt('status', Object.entries(STATUS_LABEL), filter.status)}
        <label><input type="checkbox" name="removed" value="1" checked={filter.removed} />출처에서 사라진 행사만</label>
        <button class="btn" type="submit">보기</button>
      </form>
      {rows.map((e) => (
        <section class="card" style="display:block">
          <h2>
            {e.title}
            <span class="badge">{SOURCE_LABEL[e.source] ?? e.source}</span>
            <span class="badge" style="background:#888">{STATUS_LABEL[e.status] ?? e.status}</span>
            {e.source === 'tourapi' && e.source_removed ? <span class="badge" style="background:#c60">출처에서 사라짐</span> : null}
          </h2>
          <div class="meta">{e.start_date} ~ {e.end_date}</div>
          <p>
            <a class="btn" href={`/admin/events/${e.id}/edit`}>수정</a>{' '}
            {e.status === 'approved'
              ? <PostButton action={`/admin/events/${e.id}/status`} label="숨기기" fields={{ status: 'hidden' }} />
              : <PostButton action={`/admin/events/${e.id}/status`} label={e.status === 'hidden' ? '다시 보이기' : '승인'} fields={{ status: 'approved' }} />}{' '}
            {e.source_removed ? <PostButton action={`/admin/events/${e.id}/restore`} label="사라짐 표시 해제" /> : null}{' '}
            {e.source === 'tourapi' ? null : <PostButton action={`/admin/events/${e.id}/delete`} label="삭제" confirm="정말 삭제할까요?" />}
          </p>
        </section>
      ))}
    </Layout>
  );
}

export function EventEditPage(props: {
  title: string; values: FormValues; errors: Record<string, string>; action: string;
  event?: EventRow;
}) {
  const e = props.event;
  const link = e && e.source === 'news' ? safeUrl(e.link_url) : null;
  return (
    <Layout title={T(props.title)}>
      <p><a href="/admin/events">← 전체 행사 목록</a></p>
      <h1>{props.title}</h1>
      {link ? <p><a href={link} target="_blank" rel="noopener noreferrer">원문 기사</a></p> : null}
      <EventForm values={props.values} errors={props.errors} action={props.action} mode="admin" existingImage={e?.image_url} />
      {e && e.status !== 'approved' ? (
        <p>
          <PostButton action={`/admin/events/${e.id}/status`} label="승인" fields={{ status: 'approved' }} />{' '}
          <PostButton action={`/admin/events/${e.id}/status`} label="거절" fields={{ status: 'rejected' }} />
        </p>
      ) : null}
    </Layout>
  );
}
