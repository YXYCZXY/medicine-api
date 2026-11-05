import { MedicineIntentSchema, MEDICINE_INTENT_JSON_SCHEMA } from './medicine-intent.schema.js';

const task = { action: 'update', target: '布洛芬', query_terms: ['布洛芬'], expiry: 'all', changes: { quantity: 1.5, unit: '片' } };

describe('MedicineIntentSchema', () => {
  it('支持小数库存、原文单位及多个独立目标', () => {
    expect(MedicineIntentSchema.parse({ tasks: [task, { ...task, target: '感冒灵' }] }).tasks).toHaveLength(2);
  });
  it('未提及字段不补默认值，明确清空保留 null', () => {
    const parsed = MedicineIntentSchema.parse({ tasks: [{ ...task, changes: { note: null } }] });
    expect(parsed.tasks[0].changes).toEqual({ note: null });
  });
  it.each([-1, 0.001, 2147483648, '12'])('拒绝无效库存 %s', (quantity) => {
    expect(MedicineIntentSchema.safeParse({ tasks: [{ ...task, changes: { quantity } }] }).success).toBe(false);
  });
  it.each([{ ...task, action: 'execute_sql' }, { ...task, recordId: 'unknown' }, { ...task, changes: { categoryId: 'invented' } }])('拒绝模型权限或记录 ID %#', (value) => {
    expect(MedicineIntentSchema.safeParse({ tasks: [value] }).success).toBe(false);
  });
  it('生成封闭任务结构且限制任务总数', () => {
    expect(MEDICINE_INTENT_JSON_SCHEMA).toMatchObject({ additionalProperties: false, properties: { tasks: { type: 'array', maxItems: 5 } } });
  });
});
