import 'dotenv/config';
import assert from 'node:assert/strict';
import { AiRouterService } from '../dist/ai/ai-router.service.js';
import { OllamaService } from '../dist/ai/ollama.service.js';
import { MedicineParserService } from '../dist/ai/ai-parser/medicine-parser.service.js';
import { MedicalRecordParserService } from '../dist/ai/ai-parser/medical-record-parser.service.js';
import { ReminderParserService } from '../dist/ai/ai-parser/reminder-parser.service.js';

const ollama = new OllamaService();
const medicine = new MedicineParserService(ollama);
const visit = new MedicalRecordParserService(ollama);
const reminder = new ReminderParserService(ollama);
const router = new AiRouterService(ollama);

// 只测试虚构文本的路由和提取，不访问个人资料或执行业务写入。
const cases = [
  ['功能帮助', () => router.route('MediTrace 里怎样添加就诊记录？'), (result) => assert.deepEqual(result.intents, ['app.help'])],
  ['药箱小数及片剂', () => medicine.parse('新增布洛芬，分类止痛，库存12.5片'), (result) => { assert.equal(result.tasks[0].action, 'create'); assert.equal(result.tasks[0].changes.quantity, 12.5); assert.equal(result.tasks[0].changes.unit, '片'); assert.equal(result.tasks[0].changes.categoryName, '止痛'); }],
  ['同领域多目标', () => medicine.parse('把布洛芬库存改成12片，把感冒灵库存改成3袋'), (result) => { assert.equal(result.tasks.length, 2); assert.deepEqual(result.tasks.map((task) => task.changes.quantity), [12, 3]); }],
  ['明确清空', () => medicine.parse('清空布洛芬的备注，其他内容不改'), (result) => { assert.equal(result.tasks[0].changes.note, null); assert.equal(result.tasks[0].changes.quantity, undefined); }],
  ['就诊新增', () => visit.parse('新增就诊：昨天在市医院，症状发热，医生诊断上呼吸道感染'), (result) => { assert.equal(result.tasks[0].action, 'create'); assert.equal(result.tasks[0].changes.visitDate, '昨天'); assert.equal(result.tasks[0].changes.hospitalName, '市医院'); }],
  ['历史查询', () => visit.parse('去年因发热去过哪家医院？'), (result) => { assert.equal(result.tasks[0].action, 'search'); assert.equal(result.tasks[0].date_text, '去年'); assert.ok(result.tasks[0].query_terms.includes('发热')); }],
  ['提醒新增', () => reminder.parse('明天提醒我复诊'), (result) => { assert.equal(result.tasks[0].action, 'create'); assert.equal(result.tasks[0].changes.type, 'visit'); assert.equal(result.tasks[0].changes.date_text, '明天'); }],
  ['时刻不能丢弃', () => reminder.parse('明天晚上八点提醒我复诊'), (result) => { assert.equal(result.tasks[0].changes.date_text, '明天'); assert.ok(result.tasks[0].changes.time_text?.includes('八点')); }],
  ['重复规则不能替换', () => reminder.parse('每周一晚上八点提醒我测血压'), (result) => { assert.equal(result.tasks[0].changes.repeat_text, '每周一'); assert.equal(result.tasks[0].changes.frequency, 'unsupported'); assert.ok(result.tasks[0].changes.time_text); }],
];
let failed = 0;
for (const [name, run, verify] of cases) {
  try { const result = await run(); verify(result); console.log(`PASS ${name}`); }
  catch (error) { failed += 1; console.error(`FAIL ${name}: ${error.message}`); }
}
console.log(`${cases.length - failed}/${cases.length} passed`);
process.exitCode = failed ? 1 : 0;
