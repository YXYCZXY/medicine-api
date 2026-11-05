import { BadRequestException } from '@nestjs/common';
import { formatDateOnly, toDateOnlyUtc } from '../modules/visits/visit-date.js';

/** 解析支持的明确日期及年月范围；有歧义时要求补充，不让模型猜测。 */
export function parseDateRange(text: string, today: string): { from: string; to: string } {
  const relative: Record<string, number> = { 今天: 0, 今日: 0, 昨天: -1, 前天: -2, 明天: 1, 明晚: 1, 后天: 2 };
  if (text in relative) {
    const value = toDateOnlyUtc(today);
    value.setUTCDate(value.getUTCDate() + relative[text]);
    const date = formatDateOnly(value);
    return { from: date, to: date };
  }
  const year = Number(today.slice(0, 4));
  const yearText = text === '去年' ? `${year - 1}` : text === '今年' ? `${year}` : text;
  const matchedYear = /^(\d{4})年?$/.exec(yearText);
  if (matchedYear) return { from: `${matchedYear[1]}-01-01`, to: `${matchedYear[1]}-12-31` };
  if (text === '上个月' || text === '本月' || text === '这个月') {
    const date = toDateOnlyUtc(`${today.slice(0, 7)}-01`);
    if (text === '上个月') date.setUTCMonth(date.getUTCMonth() - 1);
    const from = formatDateOnly(date);
    date.setUTCMonth(date.getUTCMonth() + 1);
    date.setUTCDate(0);
    return { from, to: formatDateOnly(date) };
  }
  const normalized = yearText.replace(/年|月/g, '-').replace(/日|号/g, '');
  const month = /^(\d{4})-(\d{1,2})-?$/.exec(normalized);
  if (month && Number(month[2]) >= 1 && Number(month[2]) <= 12) {
    const from = `${month[1]}-${month[2].padStart(2, '0')}-01`;
    const date = toDateOnlyUtc(from);
    date.setUTCMonth(date.getUTCMonth() + 1);
    date.setUTCDate(0);
    return { from, to: formatDateOnly(date) };
  }
  const exact = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(normalized);
  if (exact) {
    const date = `${exact[1]}-${exact[2].padStart(2, '0')}-${exact[3].padStart(2, '0')}`;
    const parsed = toDateOnlyUtc(date);
    if (Number.isFinite(parsed.getTime()) && formatDateOnly(parsed) === date) return { from: date, to: date };
  }
  throw new BadRequestException(`无法确定“${text}”的日期，请使用 YYYY-MM-DD 或今天、昨天、明天等明确日期`);
}

/** 写入日期必须精确到一天，不能将整年或整月默认为第一天。 */
export function parseExactDate(text: string, today: string): string {
  const range = parseDateRange(text, today);
  if (range.from !== range.to) throw new BadRequestException('请提供精确到日的日期');
  return range.from;
}

/** 解析明确时刻，上午下午及晚上按原文转换；模糊时刻要求补充。 */
export function parseTime(text: string): string {
  const clock = /^(?:凌晨|早上|上午|下午|晚上|晚间|中午)?\s*(\d{1,2}):(\d{2})$/.exec(text);
  const chinese = /^(凌晨|早上|上午|下午|晚上|晚间|中午)?([零一二两三四五六七八九十\d]+)[点时](半|一刻|三刻|[零一二三四五六七八九十\d]+分?)?$/.exec(text);
  const number = (value: string): number => {
    if (/^\d+$/.test(value)) return Number(value);
    const digits: Record<string, number> = { 零: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
    if (value === '十') return 10;
    if (value.includes('十')) {
      const [tens, ones] = value.split('十');
      return (tens ? digits[tens] : 1) * 10 + (ones ? digits[ones] : 0);
    }
    return digits[value] ?? NaN;
  };
  let hour = clock ? Number(clock[1]) : chinese ? number(chinese[2]) : NaN;
  const minute = clock ? Number(clock[2]) : chinese?.[3] === '半' ? 30 : chinese?.[3] === '一刻' ? 15 : chinese?.[3] === '三刻' ? 45 : chinese?.[3] ? number(chinese[3].replace('分', '')) : 0;
  const invalidPeriod = /^(下午|晚上|晚间|中午)/.test(text) && hour === 0;
  if (/^(凌晨|上午)/.test(text) && hour === 12) hour = 0;
  if ((/^(下午|晚上|晚间)/.test(text) && hour >= 1 && hour < 12) || (text.startsWith('中午') && hour >= 1 && hour <= 10)) hour += 12;
  if (/^(晚上|晚间)/.test(text) && hour === 12) hour = 0;
  if (invalidPeriod || !Number.isInteger(hour) || hour < 0 || hour > 23 || !Number.isInteger(minute) || minute < 0 || minute > 59 || (!clock && !chinese)) {
    throw new BadRequestException(`无法确定“${text}”的时刻，请使用 24 小时制 HH:mm`);
  }
  return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
}
