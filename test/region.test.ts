import { describe, it, expect } from 'vitest';
import { classifyRegion } from '../src/domain/region';

describe('classifyRegion', () => {
  it('classifies', () => {
    expect(classifyRegion('제주특별자치도 제주시 애월읍 애월해안로 1')).toBe('제주시 서부(애월·한림·한경·추자)');
    expect(classifyRegion('제주특별자치도 서귀포시 성산읍 일출로 1')).toBe('서귀포시 동부(남원·표선·성산)');
    expect(classifyRegion('제주특별자치도 서귀포시 중앙로 1')).toBe('서귀포시 동지역');
    expect(classifyRegion('제주시 연동 1')).toBe('제주시 동지역');
    expect(classifyRegion('제주특별자치도 제주시 구좌읍 1')).toBe('제주시 동부(조천·구좌·우도)');
    expect(classifyRegion('제주특별자치도 서귀포시 대정읍 1')).toBe('서귀포시 서부(안덕·대정)');
    expect(classifyRegion('서울시 강남구')).toBeNull();
    expect(classifyRegion(null)).toBeNull();
  });
});
