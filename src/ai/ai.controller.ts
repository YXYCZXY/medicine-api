import { Body, Controller, Post, BadRequestException, Param, ParseUUIDPipe } from '@nestjs/common';

import { AiRouterService } from './ai-router.service.js';
import type { RouterResult } from './schemas/router.schema.js';
import { AiOrchestratorService } from './ai-orchestrator.service.js';
import { AiOperationsService } from './operations/ai-operations.service.js';
import { AiMessageSchema } from './schemas/ai-message.schema.js';

@Controller('ai')
export class AiController {
  constructor(private readonly aiRouterService: AiRouterService, private readonly orchestrator: AiOrchestratorService, private readonly operations: AiOperationsService) {}

  @Post('messages')
  async parseMessage(@Body() body: unknown) {
    const parsed = AiMessageSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException('请提供 1-500 字的 message、autoAssociate 布尔值及有效的上下文参数');
    return this.orchestrator.respond(parsed.data);
  }

  @Post('operations/:id/confirm')
  confirm(@Param('id', new ParseUUIDPipe({ version: '4' })) id: string) {
    return this.operations.confirm(id);
  }

  @Post('operations/:id/cancel')
  cancel(@Param('id', new ParseUUIDPipe({ version: '4' })) id: string) {
    return this.operations.cancel(id);
  }

  /** 独立诊断入口，保留 Router 六字段契约用于真实模型回归。 */
  @Post('route')
  async routeMessage(@Body() body: unknown): Promise<RouterResult> {
    if (typeof body !== 'object' || body === null || Array.isArray(body)) {
      throw new BadRequestException('请求体必须是 JSON 对象');
    }

    const message = (body as Record<string, unknown>).message;

    if (typeof message !== 'string' || !message.trim()) {
      throw new BadRequestException('message 不能为空');
    }

    if (message.length > 500) {
      throw new BadRequestException('message 不能超过 500 个字符');
    }

    return this.aiRouterService.route(message.trim());
  }
}
