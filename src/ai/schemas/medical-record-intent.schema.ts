import { z } from 'zod';
import { DateTextSchema, MedicineSnapshotSchema, TermsSchema, TextSchema } from './domain-task.schema.js';

export const MedicalRecordTaskSchema = z.strictObject({
  action: z.enum(['search', 'create', 'update', 'delete', 'summarize']),
  target: TextSchema.max(200).nullable(),
  query_terms: TermsSchema,
  query_groups: z.array(TermsSchema.min(1)).max(8).optional(),
  date_text: DateTextSchema,
  latest: z.boolean(),
  changes: z.strictObject({
    visitDate: DateTextSchema.optional(),
    initialVisitReference: z.strictObject({
      visitDate: DateTextSchema.optional(),
      hospitalName: TextSchema.max(150).optional(),
      symptom: TextSchema.max(100).optional(),
    }).refine((reference) => Object.values(reference).some(Boolean), '请提供关联初诊的定位条件').nullable().optional(),
    hospitalName: z.string().max(150).nullable().optional(),
    department: z.string().max(20).nullable().optional(),
    doctorName: z.string().max(20).nullable().optional(),
    symptomTags: TermsSchema.optional(),
    symptomNote: z.string().max(200).nullable().optional(),
    diagnosis: z.string().max(50).nullable().optional(),
    prescription: z.string().max(500).nullable().optional(),
    advice: z.string().max(2000).nullable().optional(),
    medicines: z.array(MedicineSnapshotSchema).max(20).optional(),
  }),
});

export const MedicalRecordIntentSchema = z.strictObject({ tasks: z.array(MedicalRecordTaskSchema).max(5) });
export type MedicalRecordTask = z.infer<typeof MedicalRecordTaskSchema>;
export const MEDICAL_RECORD_INTENT_JSON_SCHEMA = z.toJSONSchema(MedicalRecordIntentSchema, { target: 'draft-7', io: 'input' });
