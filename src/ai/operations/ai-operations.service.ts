import { randomUUID } from 'node:crypto';
import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { z } from 'zod';
import { PrismaService } from '../../database/prisma/prisma.service.js';
import { Prisma } from '../../generated/prisma/client.js';
import { UserContextService } from '../../modules/auth/user-context.service.js';
import { MedicinesService } from '../../modules/medicines/medicines.service.js';
import { MEDICINE_LOCATIONS, medicineLocationId } from '../../modules/medicines/medicine-locations.js';
import { CreateMedicineDto } from '../../modules/medicines/dto/create-medicine.dto.js';
import { UpdateMedicineDto } from '../../modules/medicines/dto/update-medicine.dto.js';
import { VisitsService } from '../../modules/visits/visits.service.js';
import { CreateVisitDto } from '../../modules/visits/dto/create-visit.dto.js';
import { UpdateVisitDto } from '../../modules/visits/dto/update-visit.dto.js';
import { RemindersService } from '../../modules/reminders/reminders.service.js';
import { CreateReminderDto, ReminderFieldsDto, UpdateReminderDto } from '../../modules/reminders/dto/reminder.dto.js';
import { transactionFacade } from '../../modules/sync/sync.service.js';
import { todayInBusinessTz } from '../../modules/visits/visit-date.js';
import { parseDateRange, parseExactDate, parseTime } from '../ai-time.js';
import { validateAiDto } from '../ai-dto-validation.js';
import type { AiCard, DomainTask, OperationPreview } from '../schemas/ai-message.schema.js';
import { MedicineSnapshotSchema } from '../schemas/domain-task.schema.js';

type Snapshot = z.infer<typeof MedicineSnapshotSchema>;
export type ExecutionResult = { status: 'executed' | 'cancelled'; reply: string; card: AiCard | null };
const json = (value: unknown): Prisma.InputJsonValue => JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;

@Injectable()
export class AiOperationsService {
  constructor(private readonly prisma: PrismaService, private readonly context: UserContextService, private readonly medicines: MedicinesService, private readonly visits: VisitsService, private readonly reminders: RemindersService) {}

  /** 分类只匹配真实目录，歧义或缺失时要求用户补充。 */
  private async categoryId(name: string): Promise<string> {
    const categories = await this.medicines.findCategories();
    const matches = categories.filter((item) => item.name === name);
    if (matches.length !== 1) throw new BadRequestException(`请选择药品分类：${categories.map((item) => item.name).join('、')}`);
    return matches[0].id;
  }

  /** 保留用户明确用量，匹配药箱关联；只有明确入箱才创建库存。 */
  private async snapshot(item: Snapshot, today: string): Promise<Record<string, unknown>> {
    const { cabinet, usageNote, ...fields } = item;
    const candidates = await this.medicines.search([[item.name]], 'all', today, 7);
    const matches = candidates.filter((row) => row.name === item.name);
    if (!cabinet && (matches.length > 1 || candidates.length === 7)) throw new BadRequestException(`“${item.name}”存在多个匹配或检索结果过多，请使用唯一药品名称或在原页面选择具体批次`);
    const matched = cabinet ? undefined : matches[0];
    const unit = fields.unit ?? matched?.unit;
    if (!unit) throw new BadRequestException(`请补充“${item.name}”的单位`);
    if (matched && matched.unit !== unit) throw new BadRequestException(`“${item.name}”的药箱单位是${matched.unit}，请核对单位，不能自动换算`);
    const result: Record<string, unknown> = { ...fields, unit, medicineId: matched?.id ?? null };
    if (usageNote !== undefined) result.usageNote = usageNote;
    if (cabinet) {
      const { categoryName, expirationDate, ...stock } = cabinet;
      const locationId = stock.locationId === undefined || stock.locationId === null ? stock.locationId : medicineLocationId(stock.locationId);
      if (stock.locationId && !locationId) throw new BadRequestException('请选择药箱位置：客厅主药箱、冰箱保鲜层或随身便携药盒');
      result.cabinet = { ...stock, ...(locationId !== undefined ? { locationId } : {}), id: randomUUID(), categoryId: await this.categoryId(categoryName), ...(expirationDate !== undefined ? { expirationDate: expirationDate === null ? null : parseExactDate(expirationDate, today) } : {}) };
    }
    return result;
  }

  /** 将解析任务变成已校验且可预览的固定参数，确认前只写 AI 草稿。 */
  async prepare(input: DomainTask, selected: AiCard | null): Promise<OperationPreview> {
    const { domain, task } = input;
    if (task.action === 'search' || task.action === 'summarize') throw new BadRequestException('查询不能生成写入任务');
    if (task.action !== 'create' && !selected) throw new BadRequestException('请先选择要操作的记录');
    const today = todayInBusinessTz();
    const id = selected?.id ?? randomUUID();
    const before = selected?.facts ?? null;
    const expectedVersion = before ? Number(before.version) : null;
    let payload: Record<string, unknown> = {};
    if (task.action !== 'delete') {
      if (input.domain === 'medicine') {
        const { categoryName, expirationDate, ...fields } = input.task.changes;
        payload = { ...fields };
        if (categoryName !== undefined) payload.categoryId = await this.categoryId(categoryName);
        if (fields.locationId) {
          payload.locationId = medicineLocationId(fields.locationId);
          if (!payload.locationId) throw new BadRequestException(`请选择药箱位置：${MEDICINE_LOCATIONS.map((location) => location.label).join('、')}`);
        }
        if (expirationDate !== undefined) payload.expirationDate = expirationDate === null ? null : parseExactDate(expirationDate, today);
        if (task.action === 'create') await validateAiDto(CreateMedicineDto, payload);
        else {
          if (!Object.keys(payload).length) throw new BadRequestException('请提供要修改的字段；库存请填写修改后的总数量');
          await validateAiDto(UpdateMedicineDto, payload);
        }
      } else if (input.domain === 'medical_record') {
        const { visitDate, initialVisitReference, medicines, ...fields } = input.task.changes;
        payload = { ...fields };
        if (visitDate !== undefined) payload.visitDate = visitDate === null ? null : parseExactDate(visitDate, today);
        if (initialVisitReference !== undefined) {
          if (initialVisitReference === null) payload.initialVisitId = null;
          else {
            const range = initialVisitReference.visitDate ? parseDateRange(initialVisitReference.visitDate, today) : null;
            const matches = await this.visits.searchInitial({
              hospitalName: initialVisitReference.hospitalName,
              symptom: initialVisitReference.symptom,
              from: range?.from,
              to: range?.to,
            }, 2);
            if (!matches.length) throw new BadRequestException('未找到符合条件的初诊，请核对日期、医院或症状');
            if (matches.length > 1) throw new BadRequestException('匹配到多条初诊，请补充日期、医院或症状，或在就诊页面选择');
            payload.initialVisitId = matches[0].id;
          }
        }
        if (medicines !== undefined) {
          const current = task.action === 'update' ? await this.visits.findOne(id) : null;
          payload.medicines = await Promise.all(medicines.map(async (item) => {
            const old = current?.medicines.filter((row) => row.name === item.name);
            return { ...await this.snapshot(item, today), id: old?.length === 1 ? old[0].id : randomUUID() };
          }));
        }
        if (task.action === 'create') {
          payload = { id, initialVisitId: null, symptomTags: [], medicines: [], ...payload };
          await validateAiDto(CreateVisitDto, payload);
        } else {
          if (!Object.keys(payload).length) throw new BadRequestException('请说明需要修改的就诊字段');
          payload.expectedVersion = expectedVersion;
          await validateAiDto(UpdateVisitDto, payload);
        }
      } else {
        const { date_text, time_text, repeat_text, frequency, medicine, type, ...fields } = input.task.changes;
        payload = { ...fields };
        const reminderType = type ?? before?.type;
        if (task.action === 'update' && type !== undefined && type !== before?.type) throw new BadRequestException('现有提醒不支持改变类型，请新建另一类提醒');
        if (date_text !== undefined) payload.date = date_text === null ? null : parseExactDate(date_text, today);
        if (time_text !== undefined) payload.time = time_text === null ? null : parseTime(time_text);
        if (repeat_text !== undefined) {
          if (repeat_text === null) throw new BadRequestException('重复规则不能清空，请选择单次、每天或工作日');
          if (frequency === 'unsupported') throw new BadRequestException('当前只支持单次、每天和工作日提醒，请调整重复规则');
          if (!frequency) throw new BadRequestException('请确认提醒重复规则');
          payload.frequency = frequency;
        }
        if (medicine) {
          const { usageNote: _usageNote, ...snapshot } = await this.snapshot(medicine, today);
          payload.medicine = snapshot;
        }
        if (task.action === 'create') {
          payload = { id, type, ...(payload.date ? { frequency: 'once' } : {}), ...payload };
          if (type === 'visit' && payload.frequency === undefined) payload.frequency = 'once';
          await validateAiDto(CreateReminderDto, payload);
        } else {
          if (!Object.keys(payload).length) throw new BadRequestException('请说明需要修改的提醒字段');
          if (date_text !== undefined || time_text !== undefined || repeat_text !== undefined) {
            payload.frequency ??= before?.frequency;
            if (payload.date === undefined) payload.date = before?.date ?? null;
            if (payload.time === undefined) payload.time = before?.time ?? null;
          }
          payload.expectedVersion = expectedVersion;
          await validateAiDto(UpdateReminderDto, payload);
        }
        const merged = await validateAiDto(ReminderFieldsDto, {
          title: payload.title ?? before?.title,
          frequency: payload.frequency ?? before?.frequency,
          date: payload.date !== undefined ? payload.date : before?.date,
          time: payload.time !== undefined ? payload.time : before?.time,
          recordBloodPressure: payload.recordBloodPressure ?? before?.recordBloodPressure,
          ...(payload.medicine || before?.medicine ? { medicine: payload.medicine ?? before?.medicine } : {}),
        });
        this.reminders.validateFields(String(reminderType), merged);
        if (typeof payload.date === 'string' && (task.action === 'create' || payload.date !== before?.date) && payload.date < today) throw new BadRequestException('提醒日期不能早于今天');
        if (reminderType === 'med' && !merged.medicine) throw new BadRequestException('请提供需要提醒的药品');
      }
    }
    const preview: OperationPreview = {
      id: randomUUID(), domain, action: task.action,
      before,
      after: task.action === 'delete' ? null : { ...before, ...payload, ...(payload.categoryId ? { category: { id: payload.categoryId, name: input.domain === 'medicine' ? input.task.changes.categoryName : '' } } : {}) },
      expiresAt: new Date(Date.now() + 15 * 60 * 1000).toISOString(),
    };
    await this.prisma.ai_operations.create({ data: { id: preview.id, user_id: this.context.getUserId(), domain, action: task.action, target_id: id, expected_version: expectedVersion, payload: json(payload), preview: json(preview), expires_at: new Date(preview.expiresAt) } });
    return preview;
  }

  /** 行锁保护确认与取消；业务写入和回执一起提交，重复确认只返回原结果。 */
  async confirm(id: string): Promise<ExecutionResult> {
    const userId = this.context.getUserId();
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM ai_operations WHERE id = ${id}::uuid AND user_id = ${userId}::uuid FOR UPDATE`;
      const operation = await tx.ai_operations.findFirst({ where: { id, user_id: userId } });
      if (!operation) throw new NotFoundException('待确认操作不存在');
      if (operation.status === 'executed') return operation.result as unknown as ExecutionResult;
      if (operation.status !== 'pending') throw new ConflictException('操作已取消');
      if (operation.expires_at.getTime() <= Date.now()) throw new ConflictException('操作已过期，请重新生成预览');
      const target = operation.target_id;
      if (operation.action !== 'create') {
        let rows: Array<{ version: number }>;
        if (operation.domain === 'medicine') rows = await tx.$queryRaw`SELECT version FROM medicine_items WHERE id = ${target}::uuid AND user_id = ${userId}::uuid FOR UPDATE`;
        else if (operation.domain === 'medical_record') rows = await tx.$queryRaw`SELECT version FROM visit_records WHERE id = ${target}::uuid AND user_id = ${userId}::uuid FOR UPDATE`;
        else rows = await tx.$queryRaw`SELECT version FROM health_reminders WHERE id = ${target}::uuid AND user_id = ${userId}::uuid FOR UPDATE`;
        if (rows.length !== 1 || rows[0].version !== operation.expected_version) throw new ConflictException('记录已变化，请重新读取后确认');
      }
      const prisma = transactionFacade(tx);
      const payload = operation.payload as Record<string, unknown>;
      let result: Record<string, unknown> | null = null;
      if (operation.domain === 'medicine') {
        const service = new MedicinesService(prisma, this.context);
        if (operation.action === 'create') result = await service.create(await validateAiDto(CreateMedicineDto, payload), target);
        else if (operation.action === 'update') result = await service.update(target, await validateAiDto(UpdateMedicineDto, payload));
        else await service.remove(target);
      } else if (operation.domain === 'medical_record') {
        const service = new VisitsService(prisma, this.context);
        if (operation.action === 'create') result = await service.create(await validateAiDto(CreateVisitDto, payload));
        else if (operation.action === 'update') result = await service.update(target, await validateAiDto(UpdateVisitDto, payload));
        else await service.remove(target, operation.expected_version!);
      } else {
        const service = new RemindersService(prisma, this.context);
        if (operation.action !== 'create') {
          const old = await tx.health_reminders.findFirstOrThrow({ where: { id: target, user_id: userId }, include: { medicine: true } });
          await tx.sync_reminder_revisions.upsert({ where: { user_id_reminder_id_version: { user_id: userId, reminder_id: target, version: old.version } }, create: { user_id: userId, reminder_id: target, version: old.version, record: json(old) }, update: {} });
        }
        if (operation.action === 'create') result = await service.create(await validateAiDto(CreateReminderDto, payload));
        else if (operation.action === 'update') result = await service.update(target, await validateAiDto(UpdateReminderDto, payload));
        else await service.remove(target, operation.expected_version!);
      }
      const labels = { create: '已新增', update: '已修改', delete: '已删除' };
      const executed: ExecutionResult = { status: 'executed', reply: `${labels[operation.action as keyof typeof labels]}${operation.domain === 'medicine' ? '药箱记录' : operation.domain === 'medical_record' ? '就诊记录' : '健康提醒'}`, card: result ? { domain: operation.domain as AiCard['domain'], id: target, title: (result.name ?? result.title ?? result.hospitalName ?? '就诊记录') as string, summary: '已保存', facts: result } : null };
      await tx.ai_operations.update({ where: { id }, data: { status: 'executed', result: json(executed) } });
      return executed;
    }, { timeout: 30000 });
  }

  /** 取消仅能改变当前用户尚未执行的草稿，和确认使用同一行锁。 */
  async cancel(id: string): Promise<ExecutionResult> {
    const userId = this.context.getUserId();
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM ai_operations WHERE id = ${id}::uuid AND user_id = ${userId}::uuid FOR UPDATE`;
      const operation = await tx.ai_operations.findFirst({ where: { id, user_id: userId } });
      if (!operation) throw new NotFoundException('待确认操作不存在');
      if (operation.status === 'executed') throw new ConflictException('操作已经执行，不能取消');
      await tx.ai_operations.update({ where: { id }, data: { status: 'cancelled' } });
      return { status: 'cancelled', reply: '已取消，业务数据未修改', card: null };
    });
  }
}
