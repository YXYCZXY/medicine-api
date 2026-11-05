import type { MedicinesService } from '../modules/medicines/medicines.service.js';
import type { VisitsService } from '../modules/visits/visits.service.js';
import type { RemindersService } from '../modules/reminders/reminders.service.js';
import { AiDataService } from './ai-data.service.js';

describe('AI 查询条件', () => {
  it('查询同组词任选，修改目标只使用原词', async () => {
    const search = vi.fn().mockResolvedValue([]);
    const service = new AiDataService({ search } as unknown as MedicinesService, {} as VisitsService, {} as RemindersService);
    const task = { target: null, query_terms: ['发烧', '冰箱'], query_groups: [['发热', '退热']], expiry: 'all' as const, changes: {} };

    await service.search({ domain: 'medicine', task: { ...task, action: 'search' } });
    expect(search.mock.calls[0][0]).toEqual([['发烧', '发热', '退热'], ['冰箱']]);

    await service.search({ domain: 'medicine', task: { ...task, action: 'update' } });
    expect(search.mock.calls[1][0]).toEqual([['发烧'], ['冰箱']]);
  });
});
