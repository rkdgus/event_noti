import { describe, it, expect } from 'vitest';
import { validateEventForm } from '../src/domain/validate';

const base = {
  title: '행사', start_date: '2026-12-01', end_date: '2026-12-02',
  region: '제주시 동지역', category: '축제',
};
const errs = (f: any) => { const r = validateEventForm(f); if (r.ok) throw new Error('ok'); return r.errors; };

describe('validateEventForm', () => {
  it('accepts valid and normalizes', () => {
    const r = validateEventForm({ ...base, title: '  행사  ', end_date: '', weekdays: ['6', '0'], place_name: ' ', link_url: 'https://a.com' });
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.value.title).toBe('행사');
      expect(r.value.end_date).toBe('2026-12-01');
      expect(r.value.weekdays).toEqual([0, 6]);
      expect(r.value.place_name).toBeNull();
      expect(r.value.link_url).toBe('https://a.com');
    }
  });
  it('errors', () => {
    expect(errs({ ...base, title: '' }).title).toBe('행사명을 입력해 주세요.');
    expect(errs({ ...base, title: 'a'.repeat(201) }).title).toBeTruthy();
    expect(errs({ ...base, end_date: '2026-11-30' }).end_date).toBe('종료일이 시작일보다 빠릅니다.');
    expect(errs({ ...base, link_url: 'javascript:alert(1)' }).link_url).toBe('http:// 또는 https:// 로 시작하는 주소를 입력해 주세요.');
    expect(errs({ ...base, region: 'x' }).region).toBeTruthy();
    expect(errs({ ...base, category: 'x' }).category).toBeTruthy();
  });
  it('rejects malformed dates', () => {
    for (const d of ['2026-02-30', '2026/12/01', '', undefined]) {
      expect(errs({ ...base, start_date: d }).start_date).toBe('올바른 날짜를 입력해 주세요.');
    }
    expect(errs({ ...base, end_date: '2026-02-30' }).end_date).toBe('올바른 날짜를 입력해 주세요.');
  });
});
