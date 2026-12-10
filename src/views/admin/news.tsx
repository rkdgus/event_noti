import type { NewsItem, NewsSource } from '../../db/news';
import { Layout } from '../layout';
import { safeUrl } from '../safe-url';

const STATE_LABEL: Record<string, string> = { new: '대기', excluded: '제외됨', converted: '행사로 등록', failed: '실패' };

export function NewsPage({ sources, items, error }: { sources: NewsSource[]; items: NewsItem[]; error?: string }) {
  return (
    <Layout title="언론사 관리 - 관리자 - 제주 행사 모아보기">
      <p><a href="/admin">← 관리자 홈</a></p>
      <h1>언론사 관리</h1>
      {error ? <p class="error" role="alert">{error}</p> : null}
      <h2>수집 언론사</h2>
      {sources.map((s) => (
        <section class="card" style="display:block">
          <strong>{s.name}</strong> <span class="badge">{s.enabled ? '수집 중' : '꺼짐'}</span>
          <div class="meta">{s.rss_url}</div>
          <div class="meta">
            마지막 수집: {s.last_fetched_at ?? '아직 없음'}
            {s.last_error ? <span class="error"> · 오류: {s.last_error}</span> : null}
          </div>
          <form method="post" action={`/admin/news/sources/${s.id}/toggle`}>
            <button class="btn" type="submit">{s.enabled ? '끄기' : '켜기'}</button>
          </form>
        </section>
      ))}
      <h3>언론사 추가</h3>
      <form method="post" action="/admin/news/sources">
        <label>이름 <input name="name" required maxlength={50} /></label>
        <label>RSS 주소 <input name="rss_url" type="url" required placeholder="https://" /></label>
        <button class="btn" type="submit">추가</button>
      </form>
      <h2>최근 수집 기사</h2>
      {items.length === 0 ? <p class="empty">수집한 기사가 아직 없어요.</p> : null}
      {items.map((i) => {
        const link = safeUrl(i.url);
        return (
          <section class="card" style="display:block">
            <strong>{i.title ?? '(제목 없음)'}</strong>
            <span class="badge">{STATE_LABEL[i.state] ?? i.state}</span>
            <div class="meta">
              {i.source_name ?? ''}{i.reason ? ` · 사유: ${i.reason}` : ''}
              {link ? <> · <a href={link} rel="noopener noreferrer" target="_blank">원문 기사</a></> : null}
            </div>
            {i.state !== 'converted' ? (
              <form method="post" action={`/admin/news/items/${i.id}/convert`}>
                <button class="btn" type="submit">행사로 등록</button>
              </form>
            ) : null}
          </section>
        );
      })}
    </Layout>
  );
}
