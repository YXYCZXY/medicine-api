import { BadGatewayException, Injectable } from '@nestjs/common';
import { OllamaService } from '../ollama.service.js';
import { GLOBAL_POLICY_PROMPT } from '../prompts/global-policy.prompt.js';
import { MEDICAL_RECORD_PARSER_PROMPT } from '../prompts/medical-record-parser.prompt.js';
import { MEDICAL_RECORD_INTENT_JSON_SCHEMA, MedicalRecordIntentSchema } from '../schemas/medical-record-intent.schema.js';

@Injectable()
export class MedicalRecordParserService {
  constructor(private readonly ollama: OllamaService) {}

  /** 拆分就诊任务，校验模型字段，保留未提及与明确清空的区别。 */
  async parse(message: string) {
    const result = await this.ollama.generateStructured(`${GLOBAL_POLICY_PROMPT}\n${MEDICAL_RECORD_PARSER_PROMPT}`, message, MEDICAL_RECORD_INTENT_JSON_SCHEMA);
    const validation = MedicalRecordIntentSchema.safeParse(result);
    if (!validation.success) throw new BadGatewayException('模型返回的就诊任务结构不符合要求');
    return validation.data;
  }
}
