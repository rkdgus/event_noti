const KEYWORDS = ['축제', '공연', '전시', '마켓', '플리마켓', '장터', '체험', '개최', '열린다', '연다', '개막', '페스티벌', '콘서트', '음악회', '행사',
  '마라톤', '철인3종', '트라이애슬론', '울트라', '트레일', '트레일런', '수영', '오픈워터', '대회', '레이스', '걷기', '이벤트'];
const PAST_WORDS = ['폐막', '성료', '마무리', '결과', '우승', '입상', '완주'];
const FUTURE_WORDS = ['열린다', '연다', '개최한다', '예정'];

export function looksLikeEvent(title: string, summary: string): boolean {
  const s = `${title} ${summary}`;
  if (!KEYWORDS.some((k) => s.includes(k))) return false;
  if (PAST_WORDS.some((k) => s.includes(k)) && !FUTURE_WORDS.some((k) => s.includes(k))) return false;
  return true;
}
