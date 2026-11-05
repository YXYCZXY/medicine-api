export const ASSOCIATION_SEARCH_PROMPT = `
你只为本轮健康咨询提取关联资料的查询条件，不回答问题。
输出 medicine_terms、medical_record_terms、reminder_terms 和 date_text。
三个 terms 数组分别包含该领域与用户问题直接相关的原词及常见同义说法；每组内部任一匹配。不推断疾病、药品或治疗适用性，不把其他领域的词凑进来。
date_text 保留用户表达的时间范围原文，没有时间限制则为 null。模糊时间也必须保留，不能略去限制或猜测日期。
只使用用户当前描述的症状及明确提到的实体；历史症状不能当成当前症状。只返回指定 JSON。
`;
