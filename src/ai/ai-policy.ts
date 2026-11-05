export const HEALTH_NOTICE = '以上内容仅供健康信息参考，不能替代医生诊断与治疗。如果症状持续、加重或令你担忧，请及时就医。';
export const EMERGENCY_NOTICE = '你描述的情况可能需要紧急医疗评估。请立即联系当地急救服务或尽快前往急诊，不要等待应用内分析结果。';
export const OUT_OF_SCOPE_REPLY = '我主要提供药箱、就诊记录、健康提醒和医疗健康相关帮助。这个问题不属于我的服务范围，你可以向我咨询健康相关内容。';

/** 维护明确的危险表达，作为模型之前的补充预筛，不替代临床分诊。 */
export function hasEmergencySignal(message: string): boolean {
  // shortcut: 预筛只覆盖明确急症与紧邻否定，扩展分诊前需用临床样本验证。
  const current = message.split(/[。！？!?；;，,]|(?=现在|目前|此刻|今天)/)
    .filter((part) => !/(去年|上次|以前|历史|曾经)/.test(part))
    .map((part) => part.replace(/(?:没有|并无|未出现|不|无)(?:胸口剧痛|剧烈胸痛|胸痛|呼吸很困难|呼吸困难|喘不过气|无法呼吸|突然昏迷|失去意识|大量呕血|呼吸停止)(?:(?:和|或|、|及)(?:胸痛|呼吸困难))*/g, ''))
    .join('。');
  return /(胸口剧痛|剧烈胸痛|胸痛)/.test(current) && /(呼吸困难|呼吸很困难|喘不过气|无法呼吸)/.test(current)
    || /(突然昏迷|失去意识|大量呕血|无法呼吸|呼吸停止|服药自杀|吞了.*大量.*药)/.test(current);
}
