import { z } from 'zod';
import { MedicineTaskSchema } from './medicine-intent.schema.js';
import { MedicalRecordTaskSchema } from './medical-record-intent.schema.js';
import { ReminderTaskSchema } from './reminder-intent.schema.js';

export const DomainTaskSchema = z.discriminatedUnion('domain', [
  z.strictObject({ domain: z.literal('medicine'), task: MedicineTaskSchema }),
  z.strictObject({ domain: z.literal('medical_record'), task: MedicalRecordTaskSchema }),
  z.strictObject({ domain: z.literal('reminder'), task: ReminderTaskSchema }),
]);
export type DomainTask = z.infer<typeof DomainTaskSchema>;
export type Domain = DomainTask['domain'];
export const AiMessageSchema = z.strictObject({
  message: z.string().trim().min(1).max(500),
  autoAssociate: z.boolean(),
  contextId: z.uuid().optional(),
  selection: z.strictObject({ taskIndex: z.number().int().min(0).max(14), recordId: z.uuid() }).optional(),
}).refine((input) => !input.selection || !!input.contextId, '选择记录时必须提供上下文');

export type AiMessage = z.infer<typeof AiMessageSchema>;
export type AiCard = { domain: Domain; id: string; title: string; summary: string; facts: Record<string, unknown> };
export type OperationPreview = {
  id: string;
  domain: Domain;
  action: 'create' | 'update' | 'delete';
  before: Record<string, unknown> | null;
  after: Record<string, unknown> | null;
  expiresAt: string;
};
export type TaskResult = {
  domain: Domain;
  action: string;
  status: 'completed' | 'needs_input' | 'needs_selection' | 'pending_confirmation';
  message: string;
  cards: AiCard[];
  truncated: boolean;
  operation?: OperationPreview;
};
export type AiResponse = {
  contextId: string | null;
  reply: string;
  tasks: TaskResult[];
  safety: string[];
};
