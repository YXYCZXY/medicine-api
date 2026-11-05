import { parseDateRange, parseExactDate, parseTime } from './ai-time.js';
import { hasEmergencySignal } from './ai-policy.js';

describe('AI 时间与风险预筛', () => {
  it.each([
    ['明天', '2027-01-01', '2027-01-01'],
    ['去年', '2025-01-01', '2025-12-31'],
    ['上个月', '2026-11-01', '2026-11-30'],
    ['2024年2月', '2024-02-01', '2024-02-29'],
    ['2026年11月3日', '2026-11-03', '2026-11-03'],
  ])('日期 %s 按业务当天解析', (input, from, to) => {
    expect(parseDateRange(input, '2026-12-31')).toEqual({ from, to });
  });
  it.each(['2026-02-29', '2026-13-02', '下周', '上次', '前阵子'])('不猜测模糊或无效日期 %s', (input) => {
    expect(() => parseDateRange(input, '2026-11-03')).toThrow();
  });
  it('写入日期不能用整年替代', () => {
    expect(() => parseExactDate('去年', '2026-11-03')).toThrow('精确到日');
  });
  it.each([['晚上八点', '20:00'], ['上午八点半', '08:30'], ['下午3:15', '15:15'], ['23:59', '23:59'], ['十点二十分', '10:20'], ['晚上十二点', '00:00'], ['晚间12:30', '00:30'], ['中午十二点', '12:00'], ['中午11:30', '11:30'], ['凌晨一点', '01:00'], ['凌晨十二点', '00:00'], ['上午12:30', '00:30'], ['下午三点一刻', '15:15']])('时刻 %s', (input, expected) => expect(parseTime(input)).toBe(expected));
  it.each(['八点左右', '25:00', '八点六十分', '下午零点'])('拒绝无效或模糊时刻 %s', (input) => expect(() => parseTime(input)).toThrow());
  it('危险表达在模型之前可识别，历史和否定描述不直接认定急症', () => {
    expect(hasEmergencySignal('我突然胸口剧痛而且呼吸很困难')).toBe(true);
    expect(hasEmergencySignal('去年胸痛且呼吸困难，帮我查就诊')).toBe(false);
    expect(hasEmergencySignal('我没有胸痛和呼吸困难')).toBe(false);
    expect(hasEmergencySignal('我没有药，现在胸痛而且无法呼吸')).toBe(true);
    expect(hasEmergencySignal('我不胸痛，也不呼吸困难，只查病历')).toBe(false);
    expect(hasEmergencySignal('以前胸痛，现在胸痛且呼吸困难')).toBe(true);
  });
});
