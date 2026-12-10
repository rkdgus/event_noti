export const REGIONS = [
  '제주시 동지역',
  '제주시 동부(조천·구좌·우도)',
  '제주시 서부(애월·한림·한경·추자)',
  '서귀포시 동지역',
  '서귀포시 동부(남원·표선·성산)',
  '서귀포시 서부(안덕·대정)',
] as const;
export const CATEGORIES = ['축제', '공연·전시', '마켓', '체험·교육', '스포츠·대회', '기타'] as const;
export const SOURCES = ['tourapi', 'admin', 'submission', 'news'] as const;
export const STATUSES = ['pending', 'approved', 'rejected', 'hidden'] as const;

export type Region = (typeof REGIONS)[number];
export type Category = (typeof CATEGORIES)[number];
export type Source = (typeof SOURCES)[number];
export type Status = (typeof STATUSES)[number];
export type Weekday = 0 | 1 | 2 | 3 | 4 | 5 | 6;
export const WEEKDAY_LABELS = ['일', '월', '화', '수', '목', '금', '토'] as const;
