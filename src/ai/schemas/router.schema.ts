import { z } from 'zod';

export const RouterResultSchema = z
  .strictObject({
    scope: z.enum(['health', 'mixed', 'out_of_scope']),
    intents: z
      .array(
        z.enum([
          'medicine.search',
          'medicine.create',
          'medicine.update',
          'medicine.delete',
          'medical_record.search',
          'medical_record.create',
          'medical_record.update',
          'medical_record.delete',
          'medical_record.summarize',
          'reminder.search',
          'reminder.create',
          'reminder.update',
          'reminder.delete',
          'health.consult',
          'health.education',
          'app.help',
        ]),
      )
      .max(16)
      .refine(
        (values) => new Set(values).size === values.length,
        '意图不能重复',
      ),
    data_needs: z
      .array(z.enum(['medicine', 'medical_record', 'reminder']))
      .max(3)
      .refine(
        (values) => new Set(values).size === values.length,
        '资料类型不能重复',
      ),
    urgency: z.enum(['emergency', 'potential_urgent', 'routine', 'unknown']),
    keywords: z.array(z.string().trim().min(1).max(50)).max(10),
    symptoms: z.array(z.string().trim().min(1).max(50)).max(10),
  })
  .superRefine((result, context) => {
    if (result.scope === 'out_of_scope') {
      if (result.intents.length > 0 || result.data_needs.length > 0) {
        context.addIssue({
          code: 'custom',
          message: '域外结果不能包含健康意图或资料需求',
        });
      }
    } else if (result.intents.length === 0) {
      context.addIssue({
        code: 'custom',
        path: ['intents'],
        message: '健康相关请求必须包含意图',
      });
    }
  });

export type RouterResult = z.infer<typeof RouterResultSchema>;

// JSON Schema 约束生成结构；去重和字段关系仍由服务端 Zod 校验。
export const ROUTER_JSON_SCHEMA = z.toJSONSchema(RouterResultSchema, {
  target: 'draft-7',
  io: 'input',
});
