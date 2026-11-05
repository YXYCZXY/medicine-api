import { randomUUID } from 'node:crypto';
import { BadRequestException } from '@nestjs/common';
import type { PrismaService } from '../database/prisma/prisma.service.js';
import type { UserContextService } from '../modules/auth/user-context.service.js';
import { AiOrchestratorService } from './ai-orchestrator.service.js';
import type { AiRouterService } from './ai-router.service.js';
import type { MedicineParserService } from './ai-parser/medicine-parser.service.js';
import type { MedicalRecordParserService } from './ai-parser/medical-record-parser.service.js';
import type { ReminderParserService } from './ai-parser/reminder-parser.service.js';
import type { AiDataService } from './ai-data.service.js';
import type { AiOperationsService } from './operations/ai-operations.service.js';
import type { OllamaService } from './ollama.service.js';
import type { DomainTask, AiCard } from './schemas/ai-message.schema.js';
import { EMERGENCY_NOTICE } from './ai-policy.js';

const medicineTask = { action: 'search', target: null, query_terms: ['布洛芬'], expiry: 'all', changes: {} };
const card: AiCard = { domain: 'medicine', id: randomUUID(), title: '布洛芬', summary: '库存12片', facts: { name: '布洛芬', quantity: 12, unit: '片', version: 1, note: '不应传给咨询模型的备注' } };

function setup() {
  const route = vi.fn().mockResolvedValue({ scope: 'health', intents: ['medicine.search'], data_needs: ['medicine'], urgency: 'routine', keywords: ['布洛芬'], symptoms: [] });
  const medicine = vi.fn().mockResolvedValue({ tasks: [medicineTask] });
  const visit = vi.fn().mockResolvedValue({ tasks: [] });
  const reminder = vi.fn().mockResolvedValue({ tasks: [] });
  const search = vi.fn().mockResolvedValue({ cards: [card], truncated: false });
  const prepare = vi.fn().mockResolvedValue({ id: randomUUID(), domain: 'medicine', action: 'update', before: card.facts, after: { quantity: 10 }, expiresAt: new Date(Date.now() + 60000).toISOString() });
  const generateStructured = vi.fn().mockImplementation(async (_prompt, _message, schema) => schema.properties?.medicine_terms
    ? { medicine_terms: ['发烧', '发热', '退热'], medical_record_terms: ['发烧', '发热'], reminder_terms: [], date_text: null }
    : { answer: '请补充症状持续时间及严重程度。' });
  const prisma = { ai_interactions: { create: vi.fn().mockResolvedValue({ id: randomUUID() }), findFirst: vi.fn(), deleteMany: vi.fn() }, ai_operations: { findFirst: vi.fn(), updateMany: vi.fn(), deleteMany: vi.fn() } };
  const service = new AiOrchestratorService({ route } as unknown as AiRouterService, { parse: medicine } as unknown as MedicineParserService, { parse: visit } as unknown as MedicalRecordParserService, { parse: reminder } as unknown as ReminderParserService, { search } as unknown as AiDataService, { prepare } as unknown as AiOperationsService, { generateStructured } as unknown as OllamaService, prisma as unknown as PrismaService, { getUserId: () => 'user' } as UserContextService);
  return { service, route, medicine, visit, reminder, search, prepare, generateStructured, prisma };
}

describe('AI 编排边界', () => {
  it('明显急症不等待模型和数据库查询', async () => {
    const { service, route, search } = setup();
    expect((await service.respond({ message: '我突然胸口剧痛且呼吸困难', autoAssociate: true })).reply).toBe(EMERGENCY_NOTICE);
    expect(route).not.toHaveBeenCalled();
    expect(search).not.toHaveBeenCalled();
  });
  it('域外请求不调用解析器或业务查询', async () => {
    const { service, route, medicine, search } = setup();
    route.mockResolvedValue({ scope: 'out_of_scope', intents: [], data_needs: [], urgency: 'routine', keywords: [], symptoms: [] });
    await service.respond({ message: '写一个程序', autoAssociate: true });
    expect(medicine).not.toHaveBeenCalled();
    expect(search).not.toHaveBeenCalled();
  });
  it('关闭自动关联时咨询不读个人记录，显式查询仍可使用', async () => {
    const { service, route, search } = setup();
    route.mockResolvedValueOnce({ scope: 'health', intents: ['health.consult'], data_needs: ['medicine'], urgency: 'unknown', keywords: ['发烧'], symptoms: ['发烧'] });
    await service.respond({ message: '发烧怎么办', autoAssociate: false });
    expect(search).not.toHaveBeenCalled();
    await service.respond({ message: '布洛芬多少', autoAssociate: false });
    expect(search).toHaveBeenCalledOnce();
  });
  it('多领域任务都执行解析，写入只产生待确认预览', async () => {
    const { service, route, medicine, visit, reminder, prepare } = setup();
    route.mockResolvedValue({ scope: 'health', intents: ['medicine.update', 'medical_record.search', 'reminder.create'], data_needs: [], urgency: 'routine', keywords: [], symptoms: [] });
    medicine.mockResolvedValue({ tasks: [{ ...medicineTask, action: 'update', target: '布洛芬', changes: { quantity: 10 } }] });
    visit.mockResolvedValue({ tasks: [{ action: 'search', target: null, query_terms: ['市医院'], date_text: '去年', latest: false, changes: {} }] });
    reminder.mockResolvedValue({ tasks: [{ action: 'create', target: null, query_terms: [], date_text: null, changes: { title: '复诊', type: 'visit', date_text: '明天' } }] });
    const response = await service.respond({ message: '改库存、查就诊、建提醒', autoAssociate: false });
    expect(response.tasks.map((task) => task.status)).toEqual(['pending_confirmation', 'completed', 'pending_confirmation']);
    expect(prepare).toHaveBeenCalledTimes(2);
  });
  it('多目标不自动选第一条；候选选择无需再次依赖模型', async () => {
    const { service, search, prisma, route } = setup();
    const task: DomainTask = { domain: 'medicine', task: { ...medicineTask, action: 'update', target: '布洛芬', expiry: 'all', changes: { quantity: 10 } } };
    prisma.ai_interactions.findFirst.mockResolvedValue({ tasks: [task], expires_at: new Date(Date.now() + 60000), response: { tasks: [{ status: 'needs_selection', cards: [card] }] } });
    search.mockResolvedValue({ cards: [card], truncated: false });
    const response = await service.respond({ message: '选择此药', autoAssociate: false, contextId: randomUUID(), selection: { taskIndex: 0, recordId: card.id } });
    expect(response.tasks[0].status).toBe('pending_confirmation');
    expect(route).not.toHaveBeenCalled();
  });
  it('不能提交不在候选列表中的 ID 或读取其他用户上下文', async () => {
    const { service, prisma } = setup();
    prisma.ai_interactions.findFirst.mockResolvedValueOnce(null);
    await expect(service.respond({ message: '补充', autoAssociate: false, contextId: randomUUID() })).rejects.toThrow('不存在');
    prisma.ai_interactions.findFirst.mockResolvedValue({ tasks: [{ domain: 'medicine', task: medicineTask }], expires_at: new Date(Date.now() + 60000), response: { tasks: [{ status: 'needs_selection', cards: [card] }] } });
    await expect(service.respond({ message: '选择', autoAssociate: false, contextId: randomUUID(), selection: { taskIndex: 0, recordId: randomUUID() } })).rejects.toThrow(BadRequestException);
  });
  it('咨询只接收裁剪字段，不发送备注或完整记录', async () => {
    const { service, route, generateStructured, search } = setup();
    route.mockResolvedValue({ scope: 'health', intents: ['health.consult'], data_needs: ['medicine'], urgency: 'unknown', keywords: ['布洛芬'], symptoms: [] });
    const response = await service.respond({ message: '我发烧了', autoAssociate: true });
    expect(search).toHaveBeenCalledWith(expect.objectContaining({ task: expect.objectContaining({ query_terms: ['发烧'], query_groups: [['发热', '退热']] }) }));
    expect(generateStructured.mock.calls[1][1]).not.toContain('不应传给咨询模型的备注');
    expect(response.safety).toHaveLength(1);
  });
  it('模糊时间不参与关键词检索，也不忽略时间限制读取个人记录', async () => {
    const { service, route, generateStructured, search } = setup();
    route.mockResolvedValue({ scope: 'health', intents: ['health.consult'], data_needs: ['medical_record'], urgency: 'routine', keywords: ['布洛芬', '之前'], symptoms: [] });
    generateStructured.mockResolvedValueOnce({ medicine_terms: [], medical_record_terms: ['布洛芬'], reminder_terms: [], date_text: '之前' });
    const response = await service.respond({ message: '之前吃布洛芬需要注意什么', autoAssociate: true });
    expect(search).not.toHaveBeenCalled();
    expect(response.reply).toContain('时间范围不明确');
  });
  it('明确时间只用于就诊日期筛选，不作为检索词', async () => {
    const { service, route, generateStructured, search } = setup();
    route.mockResolvedValue({ scope: 'health', intents: ['health.consult'], data_needs: ['medical_record'], urgency: 'routine', keywords: ['发热', '上个月'], symptoms: [] });
    generateStructured.mockResolvedValueOnce({ medicine_terms: [], medical_record_terms: ['发热'], reminder_terms: [], date_text: '上个月' });
    await service.respond({ message: '上个月发热的病历怎么理解', autoAssociate: true });
    expect(search).toHaveBeenCalledWith(expect.objectContaining({ task: expect.objectContaining({ query_terms: ['发热'], date_text: '上个月' }) }));
  });
  it('总结用药时仅发送所需的就诊明细，不发送照片', async () => {
    const { service, route, visit, search, generateStructured } = setup();
    route.mockResolvedValue({ scope: 'health', intents: ['medical_record.summarize'], data_needs: ['medical_record'], urgency: 'routine', keywords: ['市医院'], symptoms: [] });
    visit.mockResolvedValue({ tasks: [{ action: 'summarize', target: null, query_terms: ['市医院'], date_text: null, latest: true, changes: {} }] });
    search.mockResolvedValue({ cards: [{ domain: 'medical_record', id: randomUUID(), title: '就诊', summary: '历史记录', facts: { visitDate: '2026-11-01', prescription: '按医嘱用药', medicines: [{ name: '测试药', dosePerTime: 1, cabinetMedicine: { quantity: 8 } }], photos: [{ uri: 'private' }] } }], truncated: false });
    await service.respond({ message: '总结上次就诊的用药', autoAssociate: false });
    expect(generateStructured.mock.calls[0][1]).toContain('测试药');
    expect(generateStructured.mock.calls[0][1]).toContain('按医嘱用药');
    expect(generateStructured.mock.calls[0][1]).not.toContain('private');
    expect(generateStructured.mock.calls[0][1]).not.toContain('cabinetMedicine');
  });
  it('功能帮助按问题交给模型，并使用应用功能说明', async () => {
    const { service, route, generateStructured } = setup();
    route.mockResolvedValue({ scope: 'health', intents: ['app.help'], data_needs: [], urgency: 'routine', keywords: [], symptoms: [] });
    generateStructured.mockResolvedValueOnce({ answer: '在药箱页面点击添加药品。' });
    const response = await service.respond({ message: '怎么添加药品', autoAssociate: false });
    expect(response.reply).toBe('在药箱页面点击添加药品。');
    expect(generateStructured.mock.calls[0][0]).toContain('药箱页面可添加');
    expect(generateStructured.mock.calls[0][1]).toBe('怎么添加药品');
  });
});
