import { Injectable, BadGatewayException } from '@nestjs/common';

import { OllamaService } from '../ollama.service.js';
import { GLOBAL_POLICY_PROMPT } from '../prompts/global-policy.prompt.js';
import { MEDICINE_PARSER_PROMPT } from '../prompts/medicine-parser.prompt.js';
import {
  MEDICINE_INTENT_JSON_SCHEMA,
  MedicineIntentSchema,
  type MedicineIntent,
} from '../schemas/medicine-intent.schema.js';

@Injectable()
export class MedicineParserService {
  constructor(private readonly ollama: OllamaService) {}

  /** 提取药箱意图并校验模型响应，不执行查询或写入。 */
  async parse(message: string): Promise<MedicineIntent> {
    const parsed = await this.ollama.generateStructured(
      `${GLOBAL_POLICY_PROMPT}\n${MEDICINE_PARSER_PROMPT}`,
      message,
      MEDICINE_INTENT_JSON_SCHEMA,
    );

    const validation = MedicineIntentSchema.safeParse(parsed);
    if (!validation.success) {
      throw new BadGatewayException('模型返回的意图结构不符合要求');
    }

    return validation.data;
  }
}
