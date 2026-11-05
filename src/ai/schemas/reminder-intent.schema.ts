import { z } from 'zod';
import { ActionSchema, DateTextSchema, MedicineSnapshotSchema, TermsSchema, TextSchema } from './domain-task.schema.js';

export const ReminderTaskSchema = z.strictObject({
  action: ActionSchema,
  target: TextSchema.max(200).nullable(),
  query_terms: TermsSchema,
  query_groups: z.array(TermsSchema.min(1)).max(8).optional(),
  date_text: DateTextSchema,
  changes: z.strictObject({
    title: TextSchema.max(200).optional(),
    type: z.enum(['med', 'daily', 'visit']).optional(),
    note: z.string().max(2000).nullable().optional(),
    date_text: DateTextSchema.optional(),
    time_text: DateTextSchema.optional(),
    repeat_text: DateTextSchema.optional(),
    frequency: z.enum(['daily', 'weekdays', 'once', 'unsupported']).optional(),
    recordBloodPressure: z.boolean().optional(),
    medicine: MedicineSnapshotSchema.optional(),
  }).superRefine((changes, context) => {
    if (changes.repeat_text !== undefined && changes.repeat_text !== null && changes.frequency === undefined) {
      context.addIssue({ code: 'custom', path: ['frequency'], message: '重复规则需要标准频次' });
    }
  }),
});

export const ReminderIntentSchema = z.strictObject({ tasks: z.array(ReminderTaskSchema).max(5) });
export type ReminderTask = z.infer<typeof ReminderTaskSchema>;
export const REMINDER_INTENT_JSON_SCHEMA = z.toJSONSchema(ReminderIntentSchema, { target: 'draft-7', io: 'input' });
