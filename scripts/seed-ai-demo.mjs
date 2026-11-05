import 'dotenv/config';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import pg from 'pg';
import { todayInBusinessTz } from '../src/modules/visits/visit-date.ts';

const { DATABASE_URL, DEV_USER_ID, NODE_ENV } = process.env;
assert(DATABASE_URL, '请配置 DATABASE_URL');
assert(NODE_ENV !== 'production', '模拟数据不能写入 production 环境');
assert(
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
    DEV_USER_ID ?? '',
  ),
  '请配置有效的 DEV_USER_ID',
);

const marker = '[MediTrace模拟数据]';
const today = todayInBusinessTz(new Date());

/** 为同一用户和场景生成稳定的 v4 格式 ID，重复执行不会重复新增。 */
function demoId(userId, key) {
  const bytes = createHash('sha256')
    .update(`meditrace-ai-demo-v1:${userId}:${key}`)
    .digest()
    .subarray(0, 16);
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = bytes.toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/** 以业务日期计算相对日期，不改变原日期或依赖主机时区。 */
function shiftDate(dateText, days) {
  const date = new Date(`${dateText}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

const medicines = [
  {
    key: 'ibuprofen-a',
    name: '布洛芬缓释胶囊',
    category: '感冒发烧',
    quantity: 12,
    unit: '粒',
    expiration_date: shiftDate(today, 180),
    efficacy: ['发烧', '发热', '疼痛'],
  },
  {
    key: 'ibuprofen-b',
    name: '布洛芬缓释胶囊',
    category: '感冒发烧',
    quantity: 6,
    unit: '粒',
    expiration_date: shiftDate(today, 5),
    efficacy: ['发烧', '发热', '疼痛'],
  },
  {
    key: 'paracetamol',
    name: '对乙酰氨基酚片',
    category: '感冒发烧',
    quantity: 8,
    unit: '片',
    expiration_date: shiftDate(today, 240),
    efficacy: ['发烧', '发热', '疼痛'],
  },
  {
    key: 'loratadine',
    name: '氯雷他定片',
    category: '过敏',
    quantity: 10,
    unit: '片',
    expiration_date: shiftDate(today, 300),
    efficacy: ['过敏', '鼻痒', '打喷嚏'],
  },
  {
    key: 'montmorillonite',
    name: '蒙脱石散',
    category: '肠胃',
    quantity: 0,
    unit: '袋',
    expiration_date: shiftDate(today, 200),
    efficacy: ['腹泻'],
  },
  {
    key: 'cough-syrup',
    name: '止咳糖浆',
    category: '感冒发烧',
    quantity: 1,
    unit: '瓶',
    expiration_date: shiftDate(today, -10),
    efficacy: ['咳嗽'],
  },
].map((medicine) => ({
  ...medicine,
  id: demoId(DEV_USER_ID, `medicine:${medicine.key}`),
  note: `${marker} ${medicine.key}；仅供检索测试，不代表适合当前服用。`,
}));

const [ibuprofen, , paracetamol, loratadine] = medicines;
const initialVisitId = demoId(DEV_USER_ID, 'visit:recent-fever');
const visits = [
  {
    key: 'last-year-fever',
    visit_date: shiftDate(today, -365),
    initial_visit_id: null,
    hospital_name: 'MediTrace模拟医院',
    department: '全科',
    symptom_tags: ['发烧', '咽痛'],
    diagnosis: '上呼吸道感染（模拟）',
    medicine: paracetamol,
  },
  {
    key: 'recent-fever',
    visit_date: shiftDate(today, -14),
    initial_visit_id: null,
    hospital_name: 'MediTrace模拟社区门诊',
    department: '全科',
    symptom_tags: ['发烧', '咳嗽'],
    diagnosis: '发热待查（模拟）',
    medicine: ibuprofen,
  },
  {
    key: 'fever-follow-up',
    visit_date: shiftDate(today, -11),
    initial_visit_id: initialVisitId,
    hospital_name: 'MediTrace模拟社区门诊',
    department: '全科',
    symptom_tags: ['咳嗽'],
    diagnosis: '发热复诊（模拟）',
    medicine: null,
  },
  {
    key: 'allergy',
    visit_date: shiftDate(today, -52),
    initial_visit_id: null,
    hospital_name: 'MediTrace模拟医院',
    department: '耳鼻喉科',
    symptom_tags: ['鼻痒', '打喷嚏'],
    diagnosis: '过敏性鼻炎（模拟）',
    medicine: loratadine,
  },
].map((visit) => ({
  ...visit,
  id: demoId(DEV_USER_ID, `visit:${visit.key}`),
  symptom_note: `${marker} 虚构历史就诊，不代表当前症状。`,
}));

const reminders = [
  {
    key: 'fever-follow-up',
    type: 'visit',
    title: '[模拟] 发热复诊',
    frequency: 'once',
    remind_date: shiftDate(today, 1),
    remind_time: null,
    record_blood_pressure: false,
  },
  {
    key: 'temperature',
    type: 'daily',
    title: '[模拟] 记录体温',
    frequency: 'daily',
    remind_date: null,
    remind_time: '20:00',
    record_blood_pressure: false,
  },
  {
    key: 'allergy-medicine',
    type: 'med',
    title: '[模拟] 过敏用药提醒',
    frequency: 'once',
    remind_date: today,
    remind_time: '21:00',
    record_blood_pressure: false,
  },
  {
    key: 'blood-pressure',
    type: 'daily',
    title: '[模拟] 工作日测量血压',
    frequency: 'weekdays',
    remind_date: null,
    remind_time: '08:00',
    record_blood_pressure: true,
  },
].map((reminder) => ({
  ...reminder,
  id: demoId(DEV_USER_ID, `reminder:${reminder.key}`),
  note: `${marker} 仅供测试，不代表实际医嘱或用药安排。`,
}));

const client = new pg.Client({
  connectionString: DATABASE_URL,
  connectionTimeoutMillis: 5000,
});
await client.connect();
try {
  await client.query('BEGIN');
  await client.query("SET LOCAL statement_timeout = '10s'");
  const user = await client.query(
    `
    INSERT INTO users (id, account, password_hash, nickname, status)
    VALUES ($1, $2, '!legacy!', 'MediTrace开发用户', 'disabled')
    ON CONFLICT (id) DO NOTHING
  `,
    [DEV_USER_ID, `legacy-${DEV_USER_ID}`],
  );

  const categories = new Map(
    (await client.query('SELECT name, id FROM medicine_categories')).rows.map(
      (row) => [row.name, row.id],
    ),
  );
  for (const medicine of medicines) {
    assert(
      categories.has(medicine.category),
      `缺少药品分类：${medicine.category}`,
    );
  }
  const insertedMedicines = await client.query(
    `
    INSERT INTO medicine_items (id, user_id, category_id, name, quantity, unit, expiration_date, efficacy, note)
    SELECT x.id, $1::uuid, x.category_id, x.name, x.quantity, x.unit, x.expiration_date, x.efficacy, x.note
    FROM jsonb_to_recordset($2::jsonb) AS x(
      id uuid, category_id uuid, name text, quantity numeric, unit text,
      expiration_date date, efficacy text[], note text
    ) ON CONFLICT (id) DO NOTHING
  `,
    [
      DEV_USER_ID,
      JSON.stringify(
        medicines.map((medicine) => ({
          ...medicine,
          category_id: categories.get(medicine.category),
        })),
      ),
    ],
  );

  const insertedVisits = await client.query(
    `
    INSERT INTO visit_records (id, user_id, visit_date, initial_visit_id, hospital_name, department, symptom_tags, symptom_note, diagnosis)
    SELECT x.id, $1::uuid, x.visit_date, x.initial_visit_id, x.hospital_name, x.department, x.symptom_tags, x.symptom_note, x.diagnosis
    FROM jsonb_to_recordset($2::jsonb) AS x(
      id uuid, visit_date date, initial_visit_id uuid, hospital_name text,
      department text, symptom_tags text[], symptom_note text, diagnosis text
    ) ON CONFLICT (id) DO NOTHING
  `,
    [DEV_USER_ID, JSON.stringify(visits)],
  );

  for (const visit of visits) {
    if (!visit.medicine) continue;
    await client.query(
      `
      INSERT INTO visit_medicines (id, visit_id, medicine_id, name, unit, usage_note, sort_order)
      VALUES ($1, $2, $3, $4, $5, $6, 0) ON CONFLICT (id) DO NOTHING
    `,
      [
        demoId(DEV_USER_ID, `visit-medicine:${visit.key}`),
        visit.id,
        visit.medicine.id,
        visit.medicine.name,
        visit.medicine.unit,
        `${marker} 仅测试关联，不提供剂量或服药建议。`,
      ],
    );
  }

  const insertedReminders = await client.query(
    `
    INSERT INTO health_reminders (id, user_id, type, title, note, frequency, remind_date, remind_time, starts_on, record_blood_pressure)
    SELECT x.id, $1::uuid, x.type, x.title, x.note, x.frequency, x.remind_date, x.remind_time, $3::date, x.record_blood_pressure
    FROM jsonb_to_recordset($2::jsonb) AS x(
      id uuid, type text, title text, note text, frequency text,
      remind_date date, remind_time text, record_blood_pressure boolean
    ) ON CONFLICT (id) DO NOTHING
  `,
    [DEV_USER_ID, JSON.stringify(reminders), today],
  );

  await client.query(
    `
    INSERT INTO health_reminder_medicines (reminder_id, medicine_id, name, unit)
    VALUES ($1, $2, $3, $4) ON CONFLICT (reminder_id) DO NOTHING
  `,
    [reminders[2].id, loratadine.id, loratadine.name, loratadine.unit],
  );

  // 提交前核对归属、标记及关联；任何失败都会回滚本次全部新增。
  const records = await client.query(
    `
    SELECT 'medicine' AS kind, id, user_id, note FROM medicine_items WHERE id = ANY($1::uuid[])
    UNION ALL SELECT 'visit', id, user_id, symptom_note FROM visit_records WHERE id = ANY($2::uuid[])
    UNION ALL SELECT 'reminder', id, user_id, note FROM health_reminders WHERE id = ANY($3::uuid[])
  `,
    [
      medicines.map((item) => item.id),
      visits.map((item) => item.id),
      reminders.map((item) => item.id),
    ],
  );
  assert.equal(records.rowCount, 14);
  assert(
    records.rows.every(
      (row) => row.user_id === DEV_USER_ID && row.note?.startsWith(marker),
    ),
    '模拟记录归属或标记不一致',
  );
  const visitLinks = await client.query(
    'SELECT visit_id, medicine_id FROM visit_medicines WHERE visit_id = ANY($1::uuid[])',
    [visits.map((item) => item.id)],
  );
  assert.equal(visitLinks.rowCount, 3);
  for (const visit of visits.filter((item) => item.medicine)) {
    assert(
      visitLinks.rows.some(
        (row) =>
          row.visit_id === visit.id && row.medicine_id === visit.medicine.id,
      ),
      '就诊药品关联不一致',
    );
  }
  const reminderLink = await client.query(
    'SELECT medicine_id FROM health_reminder_medicines WHERE reminder_id = $1',
    [reminders[2].id],
  );
  assert.equal(reminderLink.rows[0]?.medicine_id, loratadine.id);
  const followUp = await client.query(
    'SELECT initial_visit_id FROM visit_records WHERE id = $1',
    [visits[2].id],
  );
  assert.equal(followUp.rows[0]?.initial_visit_id, initialVisitId);

  await client.query('COMMIT');
  console.log(
    JSON.stringify(
      {
        userId: DEV_USER_ID,
        baseDate: today,
        inserted: {
          user: user.rowCount,
          medicines: insertedMedicines.rowCount,
          visits: insertedVisits.rowCount,
          reminders: insertedReminders.rowCount,
        },
        verified: {
          medicines: 6,
          visits: 4,
          reminders: 4,
          visitMedicineLinks: 3,
          reminderMedicineLinks: 1,
        },
      },
      null,
      2,
    ),
  );
} catch (error) {
  await client.query('ROLLBACK');
  throw error;
} finally {
  await client.end();
}
