import type { Region } from './types';

const RULES: [string[], Region][] = [
  [['조천', '구좌', '우도'], '제주시 동부(조천·구좌·우도)'],
  [['애월', '한림', '한경', '추자'], '제주시 서부(애월·한림·한경·추자)'],
  [['남원', '표선', '성산'], '서귀포시 동부(남원·표선·성산)'],
  [['안덕', '대정'], '서귀포시 서부(안덕·대정)'],
];

export function classifyRegion(address: string | null): Region | null {
  if (!address) return null;
  for (const [names, region] of RULES) {
    if (names.some((n) => address.includes(n))) return region;
  }
  if (address.includes('서귀포')) return '서귀포시 동지역';
  if (address.includes('제주시') || address.includes('제주특별자치도 제주')) return '제주시 동지역';
  return null;
}
