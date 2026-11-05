import { Injectable, BadGatewayException } from '@nestjs/common';

import { OllamaService } from './ollama.service.js';
import { GLOBAL_POLICY_PROMPT } from './prompts/global-policy.prompt.js';
import { ROUTER_PROMPT } from './prompts/router.prompt.js';
import {
  ROUTER_JSON_SCHEMA,
  RouterResultSchema,
  type RouterResult,
} from './schemas/router.schema.js';

@Injectable()
export class AiRouterService {
  constructor(private readonly ollama: OllamaService) {}

  /** 识别健康需求与关联资料建议，不读取个人资料或执行业务操作。 */
  async route(message: string): Promise<RouterResult> {
    const result = await this.ollama.generateStructured(
      `${GLOBAL_POLICY_PROMPT}\n${ROUTER_PROMPT}`,
      message,
      ROUTER_JSON_SCHEMA,
    );
    const validation = RouterResultSchema.safeParse(result);
    if (!validation.success) {
      throw new BadGatewayException('模型返回的路由结构不符合要求');
    }
    return validation.data;
  }
}
