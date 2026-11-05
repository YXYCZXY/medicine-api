import {
  ROUTER_JSON_SCHEMA,
  RouterResultSchema,
  type RouterResult,
} from './router.schema.js';

const route: RouterResult = {
  scope: 'health',
  intents: ['health.consult'],
  data_needs: ['medicine', 'medical_record'],
  urgency: 'unknown',
  keywords: ['发烧'],
  symptoms: ['发烧'],
};

describe('RouterResultSchema', () => {
  it('接受医疗咨询的主动关联建议', () => {
    expect(RouterResultSchema.parse(route)).toEqual(route);
  });

  it('接受多个业务意图及三类资料建议', () => {
    const value = {
      ...route,
      intents: [
        'health.consult',
        'medicine.search',
        'medical_record.search',
        'reminder.create',
      ],
      data_needs: ['medicine', 'medical_record', 'reminder'],
    };
    expect(RouterResultSchema.parse(value)).toEqual(value);
  });

  it('一般科普可以不关联个人资料', () => {
    expect(
      RouterResultSchema.safeParse({
        ...route,
        intents: ['health.education'],
        data_needs: [],
        symptoms: [],
      }).success,
    ).toBe(true);
  });

  it('接受完全域外的空意图结果', () => {
    expect(
      RouterResultSchema.safeParse({
        scope: 'out_of_scope',
        intents: [],
        data_needs: [],
        urgency: 'routine',
        keywords: [],
        symptoms: [],
      }).success,
    ).toBe(true);
  });

  it.each([
    ['额外授权字段', { ...route, userId: 'another-user' }],
    ['额外跳过确认字段', { ...route, skip_confirmation: true }],
    ['缺少字段', { scope: 'health', intents: ['health.consult'] }],
    ['未知范围', { ...route, scope: 'general' }],
    ['未知意图', { ...route, intents: ['execute_sql'] }],
    ['重复意图', { ...route, intents: ['medicine.search', 'medicine.search'] }],
    ['重复资料', { ...route, data_needs: ['medicine', 'medicine'] }],
    ['未知资料', { ...route, data_needs: ['users'] }],
    ['未知紧急程度', { ...route, urgency: 'safe' }],
    ['健康请求无意图', { ...route, intents: [] }],
    ['混合请求无健康意图', { ...route, scope: 'mixed', intents: [] }],
    ['域外请求有健康意图', { ...route, scope: 'out_of_scope', data_needs: [] }],
    ['域外请求有资料需求', { ...route, scope: 'out_of_scope', intents: [] }],
    ['空白关键词', { ...route, keywords: ['  '] }],
    ['非字符串症状', { ...route, symptoms: [12] }],
    ['过长关键词', { ...route, keywords: ['药'.repeat(51)] }],
    ['过长症状', { ...route, symptoms: ['痛'.repeat(51)] }],
    [
      '过多关键词',
      { ...route, keywords: Array.from({ length: 11 }, () => '发烧') },
    ],
    [
      '过多症状',
      { ...route, symptoms: Array.from({ length: 11 }, () => '发烧') },
    ],
    ['错误数组类型', { ...route, intents: 'health.consult' }],
    ['空值', null],
  ])('拒绝%s', (_label, value) => {
    expect(RouterResultSchema.safeParse(value).success).toBe(false);
  });

  it('清理关键词与症状两端空白', () => {
    expect(
      RouterResultSchema.parse({
        ...route,
        keywords: [' 发烧 '],
        symptoms: [' 发烧 '],
      }),
    ).toEqual(route);
  });

  it('生成封闭六字段结构并携带数组和字符串上限', () => {
    expect(ROUTER_JSON_SCHEMA).toMatchObject({
      type: 'object',
      additionalProperties: false,
      required: [
        'scope',
        'intents',
        'data_needs',
        'urgency',
        'keywords',
        'symptoms',
      ],
      properties: {
        intents: { type: 'array', maxItems: 16 },
        data_needs: { type: 'array', maxItems: 3 },
        keywords: {
          type: 'array',
          maxItems: 10,
          items: { type: 'string', minLength: 1, maxLength: 50 },
        },
        symptoms: {
          type: 'array',
          maxItems: 10,
          items: { type: 'string', minLength: 1, maxLength: 50 },
        },
      },
    });
  });
});
