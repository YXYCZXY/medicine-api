import { z } from 'zod';

export const ActionSchema = z.enum(['search', 'create', 'update', 'delete']);
export const TermsSchema = z.array(z.string().trim().min(1).max(100)).max(8);
export const TextSchema = z.string().trim().min(1);
export const DateTextSchema = z.string().trim().min(1).max(100).nullable();
export const QuantitySchema = z.number().min(0).max(2147483647).multipleOf(0.01);

/** 只接收用户明确提供的用药信息；真实关联 ID 由后端匹配。 */
export const MedicineSnapshotSchema = z.strictObject({
  name: TextSchema.max(100),
  unit: TextSchema.max(20).optional(),
  dosePerTime: z.number().positive().max(9999.99).multipleOf(0.01).nullable().optional(),
  timesPerDay: z.number().int().min(1).max(32767).nullable().optional(),
  medicationTimings: TermsSchema.optional(),
  usageNote: z.string().max(500).nullable().optional(),
  cabinet: z.strictObject({
    categoryName: TextSchema.max(50),
    quantity: QuantitySchema,
    expirationDate: DateTextSchema.optional(),
    efficacyTags: TermsSchema.optional(),
    locationId: TextSchema.max(100).nullable().optional(),
    note: z.string().max(500).nullable().optional(),
  }).optional(),
});
