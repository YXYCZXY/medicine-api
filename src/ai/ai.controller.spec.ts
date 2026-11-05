import { BadRequestException } from '@nestjs/common';
import { AiController } from './ai.controller.js';
import type { AiRouterService } from './ai-router.service.js';
import type { AiOrchestratorService } from './ai-orchestrator.service.js';
import type { AiOperationsService } from './operations/ai-operations.service.js';

describe('AiController', () => {
  const route = vi.fn();
  const respond = vi.fn();
  const confirm = vi.fn();
  const cancel = vi.fn();
  const controller = new AiController({ route } as unknown as AiRouterService, { respond } as unknown as AiOrchestratorService, { confirm, cancel } as unknown as AiOperationsService);
  beforeEach(() => vi.clearAllMocks());

  it.each([null, [], {}, { message: 12 }, { message: ' ', autoAssociate: true }, { message: '药'.repeat(501), autoAssociate: true }, { message: '查药箱', autoAssociate: 'yes' }, { message: '查药箱', autoAssociate: false, userId: 'other' }])('非法输入 %# 不调用业务链', async (body) => {
    await expect(controller.parseMessage(body)).rejects.toThrow(BadRequestException);
    expect(respond).not.toHaveBeenCalled();
  });
  it('消息进入编排链，诊断路由保持独立', async () => {
    respond.mockResolvedValue({ reply: '未查到记录', tasks: [], safety: [], contextId: null });
    await controller.parseMessage({ message: ' 查询布洛芬 ', autoAssociate: false });
    expect(respond).toHaveBeenCalledWith({ message: '查询布洛芬', autoAssociate: false });
    expect(route).not.toHaveBeenCalled();
    await controller.routeMessage({ message: ' 查提醒 ' });
    expect(route).toHaveBeenCalledWith('查提醒');
  });
  it('确认接口只转交操作 ID，不接收客户端替换的参数', async () => {
    await controller.confirm('operation');
    await controller.cancel('operation');
    expect(confirm).toHaveBeenCalledWith('operation');
    expect(cancel).toHaveBeenCalledWith('operation');
  });
});
