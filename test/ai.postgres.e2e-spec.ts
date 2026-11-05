import { randomUUID } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import pg from 'pg';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../src/generated/prisma/client.js';
import type { PrismaService } from '../src/database/prisma/prisma.service.js';
import type { UserContextService } from '../src/modules/auth/user-context.service.js';
import { MedicinesService } from '../src/modules/medicines/medicines.service.js';
import { VisitsService } from '../src/modules/visits/visits.service.js';
import { RemindersService } from '../src/modules/reminders/reminders.service.js';
import { AiDataService } from '../src/ai/ai-data.service.js';
import { AiOperationsService } from '../src/ai/operations/ai-operations.service.js';
import type { AiCard, DomainTask } from '../src/ai/schemas/ai-message.schema.js';
import { todayInBusinessTz } from '../src/modules/visits/visit-date.js';

const url = process.env.AI_TEST_DATABASE_URL;
const USER = '00000000-0000-4000-8000-000000000001';
const OTHER = '00000000-0000-4000-8000-000000000002';

describe.skipIf(!url)('AI 三领域 PostgreSQL 确认闭环', () => {
  let pool: pg.Pool;
  let client: PrismaClient;
  let operations: AiOperationsService;
  let data: AiDataService;
  let medicines: MedicinesService;
  let visits: VisitsService;
  let reminders: RemindersService;
  let currentUser = USER;
  let categoryId: string;
  const schema = `ai_test_${randomUUID().replaceAll('-', '')}`;

  beforeAll(async () => {
    if (!new URL(url!).pathname.endsWith('_test')) throw new Error('仅允许独立 _test 数据库');
    pool = new pg.Pool({ connectionString: url, options: `-c search_path=${schema},public`, connectionTimeoutMillis: 5000 });
    await pool.query(`CREATE SCHEMA "${schema}"`);
    for (const name of (await readdir('prisma/migrations')).filter((name) => name !== 'migration_lock.toml').sort()) await pool.query(await readFile(`prisma/migrations/${name}/migration.sql`, 'utf8'));
    client = new PrismaClient({ adapter: new PrismaPg(pool, { schema }) });
    await client.users.createMany({ data: [USER, OTHER].map((id, index) => ({ id, account: `ai-${index}`, nickname: '测试用户', password_hash: 'test-only' })) });
    categoryId = (await client.medicine_categories.findFirstOrThrow()).id;
    const context = { getUserId: () => currentUser } as UserContextService;
    const prisma = client as PrismaService;
    medicines = new MedicinesService(prisma, context);
    visits = new VisitsService(prisma, context);
    reminders = new RemindersService(prisma, context);
    data = new AiDataService(medicines, visits, reminders);
    operations = new AiOperationsService(prisma, context, medicines, visits, reminders);
  }, 30000);

  beforeEach(async () => {
    currentUser = USER;
    await pool.query('TRUNCATE ai_interactions, ai_operations, health_reminders, visit_records, medicine_items, blood_pressure_records, sync_reminder_revisions, sync_tombstones CASCADE');
  });

  afterAll(async () => {
    await client?.$disconnect();
    if (pool) { try { await pool.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`); } finally { await pool.end(); } }
  });

  async function createTask(domain: DomainTask['domain']): Promise<DomainTask> {
    if (domain === 'medicine') return { domain, task: { action: 'create', target: null, query_terms: [], expiry: 'all', changes: { name: '布洛芬', quantity: 12.5, unit: '片', categoryName: (await client.medicine_categories.findUniqueOrThrow({ where: { id: categoryId } })).name } } };
    if (domain === 'medical_record') return { domain, task: { action: 'create', target: null, query_terms: [], date_text: null, latest: false, changes: { visitDate: '今天', hospitalName: '市医院', symptomTags: ['发热'], diagnosis: '历史诊断' } } };
    return { domain, task: { action: 'create', target: null, query_terms: [], date_text: null, changes: { title: '测血压', type: 'daily', date_text: '明天', time_text: '晚上八点' } } };
  }

  async function existing(domain: DomainTask['domain']): Promise<AiCard> {
    const task = await createTask(domain);
    const preview = await operations.prepare(task, null);
    const result = await operations.confirm(preview.id);
    return result.card!;
  }

  it.each(['medicine', 'medical_record', 'reminder'] as const)('%s 新增先预览，并发确认只写一次', async (domain) => {
    const preview = await operations.prepare(await createTask(domain), null);
    expect(await client.medicine_items.count()).toBe(0);
    expect(await client.visit_records.count()).toBe(0);
    expect(await client.health_reminders.count()).toBe(0);
    const [first, second] = await Promise.all([operations.confirm(preview.id), operations.confirm(preview.id)]);
    expect(first).toEqual(second);
    expect(first.status).toBe('executed');
    expect(await client.ai_operations.count({ where: { status: 'executed' } })).toBe(1);
    expect((await client.medicine_items.count()) + (await client.visit_records.count()) + (await client.health_reminders.count())).toBe(1);
  });

  it.each(['medicine', 'medical_record', 'reminder'] as const)('%s 修改与删除均保护版本并返回真实结果', async (domain) => {
    const card = await existing(domain);
    const update = await createTask(domain);
    update.task.action = 'update';
    if (update.domain === 'medicine') update.task.changes = { quantity: 0.5, note: null };
    if (update.domain === 'medical_record') update.task.changes = { diagnosis: null, advice: '按医嘱复查' };
    if (update.domain === 'reminder') update.task.changes = { time_text: '晚上九点' };
    const preview = await operations.prepare(update, card);
    const result = await operations.confirm(preview.id);
    expect(result.card?.id).toBe(card.id);
    if (domain === 'medicine') expect(result.card?.facts.quantity).toBe(0.5);
    if (domain === 'medical_record') expect(result.card?.facts.diagnosis).toBeNull();
    if (domain === 'reminder') expect(result.card?.facts.time).toBe('21:00');
    const stale = await operations.prepare(update, card);
    await expect(operations.confirm(stale.id)).rejects.toThrow('记录已变化');
    update.task.action = 'delete';
    const deletion = await operations.prepare(update, result.card!);
    expect((await operations.confirm(deletion.id)).card).toBeNull();
  });

  it('不能确认或取消其他账号的操作，也不能读取其他账号资料', async () => {
    const preview = await operations.prepare(await createTask('medicine'), null);
    currentUser = OTHER;
    await expect(operations.confirm(preview.id)).rejects.toThrow('不存在');
    await expect(operations.cancel(preview.id)).rejects.toThrow('不存在');
    currentUser = USER;
    await operations.confirm(preview.id);
    currentUser = OTHER;
    expect((await data.search({ domain: 'medicine', task: { action: 'search', target: null, query_terms: [], expiry: 'all', changes: {} } })).cards).toEqual([]);
  });

  it('取消、过期及业务验证失败都不产生业务数据', async () => {
    const task = await createTask('medicine');
    const cancelled = await operations.prepare(task, null);
    await operations.cancel(cancelled.id);
    await expect(operations.confirm(cancelled.id)).rejects.toThrow('取消');
    const expired = await operations.prepare(task, null);
    await client.ai_operations.update({ where: { id: expired.id }, data: { expires_at: new Date(0) } });
    await expect(operations.confirm(expired.id)).rejects.toThrow('过期');
    if (task.domain === 'medicine') task.task.changes = { name: '缺少分类', quantity: 1, unit: '支' };
    await expect(operations.prepare(task, null)).rejects.toThrow();
    expect(await client.medicine_items.count()).toBe(0);
  });

  it('确认时关联记录失效会回滚，不保存已执行回执', async () => {
    const card = await existing('medicine');
    const task = await createTask('reminder');
    if (task.domain !== 'reminder') throw new Error('fixture');
    task.task.changes = { title: '服药', type: 'med', time_text: '晚上八点', repeat_text: '每天', frequency: 'daily', medicine: { name: '布洛芬', unit: '片' } };
    const pending = await operations.prepare(task, null);
    await medicines.remove(card.id);
    await expect(operations.confirm(pending.id)).rejects.toThrow();
    expect(await client.health_reminders.count()).toBe(0);
    expect((await client.ai_operations.findUniqueOrThrow({ where: { id: pending.id } })).status).toBe('pending');
  });

  it('复诊时刻和不支持的重复规则不会被悄悄丢弃', async () => {
    const task = await createTask('reminder');
    if (task.domain !== 'reminder') throw new Error('fixture');
    task.task.changes = { title: '复诊', type: 'visit', date_text: '明天', time_text: '晚上八点' };
    await expect(operations.prepare(task, null)).rejects.toThrow('不支持提醒时刻');
    task.task.changes = { title: '测血压', type: 'daily', time_text: '晚上八点', repeat_text: '每周一', frequency: 'unsupported' };
    await expect(operations.prepare(task, null)).rejects.toThrow('当前只支持');
    expect(await client.health_reminders.count()).toBe(0);
  });

  it('药名检索达到上限时不能将部分结果误判为唯一批次', async () => {
    const old = await existing('medicine');
    await client.medicine_items.update({ where: { id: old.id }, data: { created_at: new Date(0) } });
    for (let index = 0; index < 6; index++) await medicines.create({ name: `布洛芬其他规格${index}`, categoryId, quantity: 1, unit: '片' });
    await medicines.create({ name: '布洛芬', categoryId, quantity: 2, unit: '片' });
    const task = await createTask('reminder');
    if (task.domain !== 'reminder') throw new Error('fixture');
    task.task.changes = { title: '服药', type: 'med', time_text: '晚上八点', repeat_text: '每天', frequency: 'daily', medicine: { name: '布洛芬', unit: '片' } };
    await expect(operations.prepare(task, null)).rejects.toThrow('检索结果过多');
    expect(await client.health_reminders.count()).toBe(0);
  });

  it('就诊和提醒的明确日期查询不读取无关记录，结果有上限', async () => {
    await existing('medical_record');
    await existing('reminder');
    const visitsFound = await data.search({ domain: 'medical_record', task: { action: 'search', target: null, query_terms: ['市医院'], date_text: '今天', latest: false, changes: {} } });
    expect(visitsFound.cards).toHaveLength(1);
    expect(visitsFound.cards[0].facts.visitDate).toBe(todayInBusinessTz());
    const remindersFound = await data.search({ domain: 'reminder', task: { action: 'search', target: null, query_terms: [], date_text: '昨天', changes: {} } });
    expect(remindersFound.cards).toHaveLength(0);
    for (let index = 0; index < 8; index++) await medicines.create({ name: `限量药${index}`, categoryId, quantity: 1, unit: '支' });
    const found = await data.search({ domain: 'medicine', task: { action: 'search', target: null, query_terms: ['限量药'], expiry: 'all', changes: {} } });
    expect(found.cards).toHaveLength(6);
    expect(found.truncated).toBe(true);
  });

  it('症状同义词可关联真实用途标签，提醒查询不虚构打卡状态', async () => {
    await medicines.create({ name: '退热药', categoryId, quantity: 2, unit: '片', efficacyTags: ['退热'] });
    const found = await data.search({ domain: 'medicine', task: { action: 'search', target: null, query_terms: ['发烧'], query_groups: [['退热']], expiry: 'all', changes: {} } });
    expect(found.cards).toHaveLength(1);
    await existing('reminder');
    const schedule = await data.search({ domain: 'reminder', task: { action: 'search', target: null, query_terms: [], date_text: '明天', changes: {} } });
    expect(schedule.cards[0].facts).not.toHaveProperty('done');
    expect(schedule.cards[0].facts).not.toHaveProperty('checkin');
  });

  it('工作日提醒不会出现在周末单日查询中', async () => {
    await reminders.create({ id: randomUUID(), title: '工作日测量', type: 'daily', frequency: 'weekdays', time: '08:00' });
    const saturday = '2099-01-03';
    expect(new Date(`${saturday}T00:00:00Z`).getUTCDay()).toBe(6);
    expect(await reminders.search([], saturday, saturday, 7)).toEqual([]);
    expect(await reminders.search([], saturday, '2099-01-05', 7)).toHaveLength(1);
  });
});
