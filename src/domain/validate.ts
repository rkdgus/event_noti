import { CATEGORIES, REGIONS, type Category, type Region, type Weekday } from './types';
import { parseWeekdays } from './dates';

export type EventInput = {
  title: string;
  start_date: string;
  end_date: string;
  weekdays: Weekday[] | null;
  time_text: string | null;
  place_name: string | null;
  address: string | null;
  region: Region;
  category: Category;
  fee_text: string | null;
  description: string | null;
  link_url: string | null;
  submitter_contact: string | null;
};

type Form = Record<string, string | string[] | undefined>;
type Result = { ok: true; value: EventInput } | { ok: false; errors: Record<string, string> };

const DATE_ERR = '올바른 날짜를 입력해 주세요.';

function str(form: Form, key: string): string {
  const v = form[key];
  const s = Array.isArray(v) ? v[0] : v;
  return (s ?? '').trim();
}

export function isValidDate(s: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (!m) return false;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const dt = new Date(Date.UTC(y, mo - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === mo - 1 && dt.getUTCDate() === d;
}

const MAX: Record<string, number> = {
  title: 200, time_text: 200, place_name: 200, address: 300, fee_text: 200,
  description: 2000, link_url: 500, submitter_contact: 200,
};

export function validateEventForm(form: Form): Result {
  const errors: Record<string, string> = {};

  const title = str(form, 'title');
  if (!title) errors.title = '행사명을 입력해 주세요.';
  else if (title.length > MAX.title) errors.title = `행사명은 ${MAX.title}자 이하로 입력해 주세요.`;

  const start = str(form, 'start_date');
  if (!isValidDate(start)) errors.start_date = DATE_ERR;
  const endRaw = str(form, 'end_date');
  const end = endRaw || start;
  if (endRaw && !isValidDate(endRaw)) errors.end_date = DATE_ERR;
  else if (!errors.start_date && end < start) errors.end_date = '종료일이 시작일보다 빠릅니다.';

  const region = str(form, 'region');
  if (!(REGIONS as readonly string[]).includes(region)) errors.region = '지역을 선택해 주세요.';
  const category = str(form, 'category');
  if (!(CATEGORIES as readonly string[]).includes(category)) errors.category = '분류를 선택해 주세요.';

  const opt = (key: string): string | null => {
    const s = str(form, key);
    if (!s) return null;
    if (s.length > MAX[key]) errors[key] = `${MAX[key]}자 이하로 입력해 주세요.`;
    return s;
  };
  const time_text = opt('time_text');
  const place_name = opt('place_name');
  const address = opt('address');
  const fee_text = opt('fee_text');
  const description = opt('description');
  const submitter_contact = opt('submitter_contact');
  const link_url = opt('link_url');
  if (link_url && !errors.link_url && !/^https?:\/\/\S+$/i.test(link_url)) {
    errors.link_url = 'http:// 또는 https:// 로 시작하는 주소를 입력해 주세요.';
  }

  const wRaw = form.weekdays;
  const wList = Array.isArray(wRaw) ? wRaw : wRaw ? [wRaw] : [];
  const weekdays = parseWeekdays(wList.join(","));

  if (Object.keys(errors).length) return { ok: false, errors };
  return {
    ok: true,
    value: {
      title, start_date: start, end_date: end, weekdays, time_text, place_name, address,
      region: region as Region, category: category as Category, fee_text, description,
      link_url, submitter_contact,
    },
  };
}
