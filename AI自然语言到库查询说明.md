# AI：自然语言如何变成数据库查询

本文说明用户说一句话之后，系统如何把它转换成对药箱 / 就诊 / 提醒的限量检索。核心结论：

> **模型从不写 SQL，也不直接访问数据库。**  
> 模型只负责把自然语言「翻译」成结构化意图与检索词；真正查库的是后端写死的 `MedicinesService.search` / `VisitsService.search` / `RemindersService.search`。

相关总览见 [AI功能实现说明.md](AI功能实现说明.md)。

---

## 1. 总流程

```mermaid
flowchart TD
  A["用户自然语言"] --> B["急症正则预筛"]
  B --> C["Router 认意图<br/>scope / intents / data_needs / keywords / symptoms"]
  C --> D{"检索词从哪来?"}
  D -->|"intents 含 *.search / summarize"| E["领域 Parser 抽参数"]
  D -->|"health.consult + autoAssociate + data_needs"| F["关联检索 Prompt 抽 terms"]
  E --> G["DomainTask<br/>action=search<br/>query_terms + query_groups"]
  F --> G
  G --> H["processTask → AiDataService.search"]
  H --> I["组装 termGroups"]
  I --> J["业务 Service.search<br/>Prisma findMany"]
  J --> K["AiCard 最多 6 条<br/>id 来自数据库"]
  K --> L["可选：裁剪证据后交给咨询 Prompt 生成 reply"]
```

| 阶段 | 产出 | 是否触库 |
| --- | --- | --- |
| 用户输入 | `"我头有点痛…返回就诊、药品"` | 否 |
| Router | intents、data_needs、keywords、symptoms | 否 |
| 领域 Parser 或自动关联 | `query_terms` / `query_groups` / `date_text` | 否 |
| DomainTask | `{ domain, task: { action: "search", ... } }` | 否 |
| AiDataService | `termGroups = [["发烧","发热",...]]` | 即将 |
| 业务 `search()` | `findMany({ user_id, AND/OR contains })` | **是** |
| 返回 | `tasks[].cards` + 可选咨询 `reply` | 已查完 |

---

## 2. 用一句完整例子走通

用户输入：

> 我头有点痛好像有些发烧了。你能返回相关的就诊记录、药品信息。

请求体示例：

```json
{
  "message": "我头有点痛好像有些发烧了。你能返回相关的就诊记录、药品信息。",
  "autoAssociate": true
}
```

### 2.1 Router：还没查库，先认「要做什么」

因为用户**明确要求**返回就诊记录和药品，Router 通常会同时给出咨询意图与查询意图（示意，以实际模型输出为准）：

```json
{
  "scope": "health",
  "intents": ["health.consult", "medicine.search", "medical_record.search"],
  "data_needs": ["medicine", "medical_record"],
  "urgency": "unknown",
  "keywords": ["头痛", "发烧"],
  "symptoms": ["头痛", "发烧"]
}
```

要点：

- `medicine.search` / `medical_record.search`：明确查询，后续会走领域 Parser。
- `health.consult`：后面可能再生成结合个人资料的文字回答。
- `data_needs`：只是「建议关联哪些资料」，本身不等于已经查库。
- 这一步**不访问数据库**。

### 2.2 得到检索词：两条路径

#### 路径 A：领域 Parser（本例主路径）

编排层看到 intents 含 `medicine.*` / `medical_record.*`，分别调用药箱、就诊 Parser。

示意输出：

```json
// MedicineParser
{
  "tasks": [{
    "action": "search",
    "target": null,
    "query_terms": ["发烧"],
    "query_groups": [["发热", "退烧", "头痛"]],
    "expiry": "all",
    "changes": {}
  }]
}

// MedicalRecordParser
{
  "tasks": [{
    "action": "search",
    "target": null,
    "query_terms": ["发烧"],
    "query_groups": [["发热", "头痛"]],
    "date_text": null,
    "latest": false,
    "changes": {}
  }]
}
```

字段含义：

| 字段 | 含义 |
| --- | --- |
| `action` | `search` 表示只读查询 |
| `query_terms` | 主检索词列表；多个主词之间是 **AND** |
| `query_groups` | 与 `query_terms` 按下标对应的同义词；**同组内 OR** |
| `date_text` | 时间原文（如「去年」）；`null` 表示不限日期 |
| `expiry` | 药箱有效期筛选：`all` / `expired` / `expiring` |
| `latest` | 就诊是否只要最近一条 |

编排层包装为：

```ts
{ domain: 'medicine', task: { action: 'search', query_terms: [...], ... } }
{ domain: 'medical_record', task: { action: 'search', query_terms: [...], ... } }
```

并按 Router 的完整 intent 过滤，避免 Parser 多抽无关任务。

#### 路径 B：自动关联检索（可选备用）

触发条件（三者同时满足）：

1. Router 含 `health.consult`
2. 请求 `autoAssociate === true`
3. `data_needs` 非空

若用户只说「我发烧了怎么办」、**没有**明确 `*.search`，才会主要靠这条路径补 search 任务。

关联检索 Prompt 输出示意：

```json
{
  "medicine_terms": ["发烧", "发热", "头痛"],
  "medical_record_terms": ["发烧", "发热", "头痛"],
  "reminder_terms": [],
  "date_text": null
}
```

编排层再手工拼成与路径 A 相同形态的 `DomainTask`（`action: 'search'`）。

对本例：Parser 已经生成了药箱/就诊 search，自动关联发现该领域已有 search/summarize 会 **跳过**，避免查两次。

关闭 `autoAssociate` 且本轮只有咨询、没有显式任务时，reply 会注明未自动读取个人记录。

### 2.3 processTask：search 直接查，不生成写入预览

```ts
// AiOrchestratorService.processTask 逻辑摘要
const found = await this.data.search(input);
if (action === 'search' || action === 'summarize') {
  return { status: 'completed', cards: found.cards, truncated: found.truncated, ... };
}
```

查询任务状态为 `completed`（有无结果都算完成）；**不会**进入 `ai_operations` 确认流程。

---

## 3. AiDataService：任务如何变成 termGroups

代码：[`src/ai/ai-data.service.ts`](src/ai/ai-data.service.ts)

```ts
const termGroups = query_terms.map((term, index) => [
  term,
  ...(query_groups?.[index] ?? []),
]);
// 例：[["发烧", "发热", "退烧", "头痛"]]
```

语义：

```
termGroups = [
  [主词1, 同义A, 同义B],  // 组内 OR
  [主词2, 同义C],         // 组内 OR
]
// 组与组之间 AND（都要命中）
```

然后按领域调用：

| domain | 调用 |
| --- | --- |
| `medicine` | `medicines.search(termGroups, expiry, today, 7)` |
| `medical_record` | `visits.search(termGroups, from, to, latest ? 1 : 7)` |
| `reminder` | `reminders.search(termGroups, from, to, 7)` |

`date_text` 若有值，先经 `parseDateRange` 变成 `{ from, to }`；模糊日期直接要求用户补充，不让模型猜具体日。

最后 `cards.slice(0, 6)`，多于 6 条则 `truncated: true`。卡片的 `id` / `facts` **全部来自数据库**，不是模型编的。

---

## 4. 业务层：真正的数据库查询

### 4.1 药箱 `MedicinesService.search`

文件：[`src/modules/medicines/medicines.service.ts`](src/modules/medicines/medicines.service.ts)

对当前用户大致等价于：

```sql
SELECT ... FROM medicine_items
WHERE user_id = :currentUser
  AND (
       name ILIKE '%发烧%'
    OR '发烧' = ANY(efficacy)          -- 用途标签
    OR location ILIKE '%...'
    OR category.name ILIKE '%发烧%'
    OR /* 同组「发热」「退烧」等同理 OR */
  )
ORDER BY created_at DESC, id DESC
LIMIT 7;
```

Prisma 形态：

```ts
where: {
  user_id: this.getUserId(),
  AND: termGroups.map((group) => ({
    OR: group.flatMap((term) => [
      { name: { contains: term, mode: 'insensitive' } },
      { efficacy: { has: term } },
      { location: { contains: medicineLocationId(term) ?? term, mode: 'insensitive' } },
      { medicine_categories: { name: { contains: term, mode: 'insensitive' } } },
    ]),
  })),
  // expiry === expired / expiring 时再加 expiration_date 条件
}
```

因此：库里若有「布洛芬」且用途标签含「退烧」/「发热」，可能被命中。  
**不是**模型先断定「该吃布洛芬」再按药名去查。

### 4.2 就诊 `VisitsService.search`

文件：[`src/modules/visits/visits.service.ts`](src/modules/visits/visits.service.ts)

在当前用户的 `visit_records` 上，对每组词做 OR 匹配：

- `hospital_name` contains
- `diagnosis` contains
- `symptom_tags` has
- `symptom_note` contains
- `department` / `doctor_name` contains
- 关联用药名 `visit_medicines.name` contains

可叠加 `visit_date` 范围；`latest` 时 `take: 1`，否则 `take: 7`。

### 4.3 提醒 `RemindersService.search`

按标题、关联药名等关键词 + 可选执行日范围筛选，同样限量、绑定 `user_id`。

### 4.4 共同约束

- 始终 `user_id = 当前登录用户`，账号隔离。
- DB `take` 有限量（通常 7），展示最多 6 条。
- 无向量语义检索：就是关键词 `contains` / 数组 `has`，靠模型给出的原词与同义扩展召回。

---

## 5. 查到之后怎么返回给用户

对本例（明确要返回记录 + 可能还有咨询）：

1. 两个 search 任务 → `status: completed`，`tasks[].cards` 带真实记录。
2. 若含 `health.consult` / `health.education`：把卡片事实按白名单裁剪为 `authorized_evidence`，交给咨询 Prompt 生成 `reply`。
3. `safety` 追加健康免责声明。
4. 客户端既可展示结构化卡片，也可展示自然语言说明。

咨询阶段模型**不得编造**库存或病历，只能引用后端提供的证据。

---

## 6. 「明确查询」vs「自动关联」对照

| | 明确查询 | 自动关联检索 |
| --- | --- | --- |
| 典型说法 | 「返回相关药品和就诊记录」 | 「我发烧了怎么办」 |
| Router | 含 `medicine.search` 等 | 常仅有 `health.consult`，`data_needs` 有值 |
| 检索词来源 | 领域 Parser | `ASSOCIATION_SEARCH_PROMPT` |
| 是否依赖 `autoAssociate` | 否 | 是 |
| 查库方式 | 相同：最终都是 DomainTask → AiDataService → 业务 search | 同左 |

特殊规则：自动关联时，若药箱领域带了 `date_text` 但 **没有当前症状**（`symptoms` 为空），不自动查药箱，避免「去年某次就诊」被误用来扫库存。

---

## 7. 容易误解的三点

1. **没有「模型生成 SQL」或「语义向量搜全库」**  
   LLM 只产出 intents 与检索词；SQL/Prisma 条件写死在业务 Service。

2. **命中相关药 ≠ 推荐用药**  
   标签或名称与「发烧」相关的药可能被搜出；适不适合服用由咨询 Prompt 保守表述，并带免责声明。

3. **写操作是另一条链**  
   `create` / `update` / `delete` 走 `AiOperationsService.prepare` → 预览 → 用户 confirm 才改库。  
   本文只讲 **search / summarize 只读查询**。

---

## 8. 相关代码索引

| 环节 | 文件 |
| --- | --- |
| 主编排（触发 Parser / 自动关联 / processTask） | [`src/ai/ai-orchestrator.service.ts`](src/ai/ai-orchestrator.service.ts) |
| Router | [`src/ai/ai-router.service.ts`](src/ai/ai-router.service.ts)、[`src/ai/prompts/router.prompt.ts`](src/ai/prompts/router.prompt.ts) |
| 领域 Parser | [`src/ai/ai-parser/`](src/ai/ai-parser/) + [`src/ai/prompts/*-parser.prompt.ts`](src/ai/prompts/) |
| 自动关联 Prompt | [`src/ai/prompts/association-search.prompt.ts`](src/ai/prompts/association-search.prompt.ts) |
| 任务 → 业务查询 | [`src/ai/ai-data.service.ts`](src/ai/ai-data.service.ts) |
| 药箱 / 就诊 / 提醒检索 | [`medicines.service.ts`](src/modules/medicines/medicines.service.ts)、[`visits.service.ts`](src/modules/visits/visits.service.ts)、[`reminders.service.ts`](src/modules/reminders/reminders.service.ts) |
| 日期解析 | [`src/ai/ai-time.ts`](src/ai/ai-time.ts) |

---

## 9. 一句话心智模型

```
自然语言
  → Router 决定「查哪些领域」
  → Parser 或自动关联决定「用哪些词查」
  → AiDataService 把词编成 termGroups
  → 业务 search() 用 user_id + contains/has 限量查库
  → 返回真实卡片（可选再给咨询模型当证据）
```

**模型负责听懂；后端负责查得到、查得少、只查当前用户。**
