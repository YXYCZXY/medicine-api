import { Injectable } from '@nestjs/common';
import { MedicinesService } from '../modules/medicines/medicines.service.js';
import { VisitsService } from '../modules/visits/visits.service.js';
import { RemindersService } from '../modules/reminders/reminders.service.js';
import { todayInBusinessTz } from '../modules/visits/visit-date.js';
import { parseDateRange } from './ai-time.js';
import type { AiCard, DomainTask } from './schemas/ai-message.schema.js';

@Injectable()
export class AiDataService {
  constructor(private readonly medicines: MedicinesService, private readonly visits: VisitsService, private readonly reminders: RemindersService) {}

  /** 只调用当前用户的限量业务查询，卡片 ID 和事实均来自数据库。 */
  async search(input: DomainTask): Promise<{ cards: AiCard[]; truncated: boolean }> {
    const today = todayInBusinessTz();
    const termGroups = input.task.query_terms.length
      ? input.task.query_terms.map((term, index) => [term, ...(input.task.action === 'search' || input.task.action === 'summarize' ? input.task.query_groups?.[index] ?? [] : [])])
      : input.task.target ? [[input.task.target]] : [];
    let cards: AiCard[];
    if (input.domain === 'medicine') {
      const rows = await this.medicines.search(termGroups, input.task.expiry, today, 7);
      cards = rows.map((row) => ({ domain: 'medicine', id: row.id, title: row.name, summary: `库存 ${row.quantity}${row.unit}；有效期 ${row.expirationDate ?? '未填写'}`, facts: { ...row } }));
    } else {
      const range = input.task.date_text ? parseDateRange(input.task.date_text, today) : null;
      if (input.domain === 'medical_record') {
        const rows = await this.visits.search(termGroups, range?.from ?? null, range?.to ?? null, input.task.latest ? 1 : 7);
        const records = input.task.action === 'summarize' ? await Promise.all(rows.map((row) => this.visits.findOne(row.id))) : rows;
        cards = records.map((row) => ({ domain: 'medical_record', id: row.id, title: `${row.visitDate} ${row.hospitalName ?? '就诊记录'}`, summary: `历史记录：${row.diagnosis ?? (row.symptomTags.join('、') || '未填写诊断')}`, facts: { ...row } }));
      } else {
        const rows = await this.reminders.search(termGroups, range?.from ?? null, range?.to ?? null, 7);
        cards = rows.filter((row) => !range || row.occurrenceDate !== null).map((row) => ({ domain: 'reminder', id: row.id, title: row.title, summary: `${row.frequency === 'daily' ? '每天' : row.frequency === 'weekdays' ? '工作日' : row.date ?? '日期未填写'} ${row.time ?? ''}`, facts: { ...row } }));
      }
    }
    return { cards: cards.slice(0, 6), truncated: cards.length > 6 };
  }
}
