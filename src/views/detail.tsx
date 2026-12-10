import { safeUrl } from './safe-url';
import type { EventRow } from '../db/events';
import { dateLabel, isOngoing } from './list';
import { Layout } from './layout';

export function DetailPage({ e, today, next }: { e: EventRow; today: string; next?: string }) {
  const q = encodeURIComponent(e.place_name || e.address || e.title);
  return (
    <Layout title={`${e.title} - 제주 행사 모아보기`}>
      <p><a href="/">← 목록으로</a></p>
      {safeUrl(e.image_url) ? <img class="detail-img" src={safeUrl(e.image_url)!} alt="" /> : null}
      <h1>
        {e.title}
        {isOngoing(e, today) ? <span class="badge">진행 중</span> : null}
      </h1>
      <dl class="detail">
        <dt>기간</dt>
        <dd>{dateLabel(e, next, today)}{e.weekdays ? ` (${e.start_date} ~ ${e.end_date})` : ''}</dd>
        {e.time_text ? <><dt>시간</dt><dd>{e.time_text}</dd></> : null}
        {e.place_name || e.address ? (
          <><dt>장소</dt><dd>{[e.place_name, e.address].filter(Boolean).join('\n')}</dd></>
        ) : null}
        {e.region ? <><dt>지역</dt><dd>{e.region}</dd></> : null}
        {e.category ? <><dt>분류</dt><dd>{e.category}</dd></> : null}
        {e.fee_text ? <><dt>요금</dt><dd>{e.fee_text}</dd></> : null}
        {e.description ? <><dt>설명</dt><dd>{e.description}</dd></> : null}
        {safeUrl(e.link_url) ? <><dt>링크</dt><dd><a href={safeUrl(e.link_url)!} rel="noopener noreferrer" target="_blank">{safeUrl(e.link_url)}</a></dd></> : null}
      </dl>
      <p>
        <a class="btn" href={`https://map.kakao.com/?q=${q}`} rel="noopener noreferrer">카카오맵에서 열기</a>{' '}
        <a class="btn" href={`https://map.naver.com/p/search/${q}`} rel="noopener noreferrer">네이버지도에서 열기</a>
      </p>
    </Layout>
  );
}
