import {
  Injectable,
  BadGatewayException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { z } from 'zod';

const OllamaResponseSchema = z.object({
  message: z.object({ content: z.string() }),
});

@Injectable()
export class OllamaService {
  private readonly ollamaUrl = (
    process.env.OLLAMA_BASE_URL || 'http://127.0.0.1:11434'
  ).replace(/\/+$/, '');

  private readonly model =
    process.env.OLLAMA_MODEL ||
    'hf.co/lmstudio-community/Qwen2.5-7B-Instruct-1M-GGUF:Q4_K_M';

  /** 按给定结构调用模型并解析 JSON，业务校验交给对应解析器。 */
  async generateStructured(
    systemPrompt: string,
    message: string,
    jsonSchema: Record<string, unknown>,
  ): Promise<unknown> {
    let response: Response;
    try {
      response = await fetch(`${this.ollamaUrl}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: this.model,
          messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: message },
          ],
          format: jsonSchema,
          stream: false,
          options: { temperature: 0 },
        }),
        signal: AbortSignal.timeout(120000),
      });
    } catch {
      throw new ServiceUnavailableException(
        '无法连接 Ollama 服务，或模型响应超时',
      );
    }

    if (!response.ok) {
      throw new BadGatewayException(
        `Ollama 请求失败，HTTP 状态码：${response.status}`,
      );
    }

    let result: unknown;
    try {
      result = await response.json();
    } catch {
      throw new BadGatewayException('Ollama 返回了无效的 HTTP JSON 响应');
    }

    if (typeof result !== 'object' || result === null) {
      throw new BadGatewayException('Ollama 响应格式不正确');
    }
    const envelope = OllamaResponseSchema.safeParse(result);
    if (!envelope.success) {
      throw new BadGatewayException('模型没有返回有效内容');
    }

    try {
      return JSON.parse(envelope.data.message.content) as unknown;
    } catch {
      throw new BadGatewayException('模型返回的内容不是有效 JSON');
    }
  }
}
