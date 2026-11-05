import { BadGatewayException, Injectable } from '@nestjs/common';
import { OllamaService } from '../ollama.service.js';
import { GLOBAL_POLICY_PROMPT } from '../prompts/global-policy.prompt.js';
import { REMINDER_PARSER_PROMPT } from '../prompts/reminder-parser.prompt.js';
import { REMINDER_INTENT_JSON_SCHEMA, ReminderIntentSchema } from '../schemas/reminder-intent.schema.js';

@Injectable()
export class ReminderParserService {
  constructor(private readonly ollama: OllamaService) {}

  /** 提取健康提醒参数，时间原文交给后端确定性解析。 */
  async parse(message: string) {
    const result = await this.ollama.generateStructured(`${GLOBAL_POLICY_PROMPT}\n${REMINDER_PARSER_PROMPT}`, message, REMINDER_INTENT_JSON_SCHEMA);
    const validation = ReminderIntentSchema.safeParse(result);
    if (!validation.success) throw new BadGatewayException('模型返回的提醒任务结构不符合要求');
    return validation.data;
  }
}
