import { z } from 'zod';
import { ActionSchema, DateTextSchema, QuantitySchema, TermsSchema, TextSchema } from './domain-task.schema.js';

export const MedicineTaskSchema = z.strictObject({
  action: ActionSchema,
  target: TextSchema.max(200).nullable(),
  query_terms: TermsSchema,
  query_groups: z.array(TermsSchema.min(1)).max(8).optional(),
  expiry: z.enum(['all', 'expired', 'expiring']),
  changes: z.strictObject({
    name: TextSchema.max(100).optional(),
    categoryName: TextSchema.max(50).optional(),
    quantity: QuantitySchema.optional(),
    unit: TextSchema.max(20).optional(),
    expirationDate: DateTextSchema.optional(),
    dosePerTime: z.number().positive().max(9999.99).multipleOf(0.01).nullable().optional(),
    timesPerDay: z.number().int().min(1).max(32767).nullable().optional(),
    efficacyTags: TermsSchema.optional(),
    medicationTimings: TermsSchema.optional(),
    locationId: TextSchema.max(100).nullable().optional(),
    note: z.string().max(500).nullable().optional(),
  }),
});

export const MedicineIntentSchema = z.strictObject({ tasks: z.array(MedicineTaskSchema).max(5) });
export type MedicineTask = z.infer<typeof MedicineTaskSchema>;
export type MedicineIntent = z.infer<typeof MedicineIntentSchema>;

export const MEDICINE_INTENT_JSON_SCHEMA = z.toJSONSchema(
  MedicineIntentSchema,
  {
    target: 'draft-7',
    io: 'input',
  },
);
