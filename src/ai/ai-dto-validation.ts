import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { createValidationException } from '../common/validation/validation-exception.factory.js';

/** 内部 Service 调用同样执行 DTO 白名单校验，不依赖 HTTP ValidationPipe。 */
export async function validateAiDto<T extends object>(type: new () => T, input: Record<string, unknown>): Promise<T> {
  const value = plainToInstance(type, input);
  const errors = await validate(value, { whitelist: true, forbidNonWhitelisted: true, forbidUnknownValues: true });
  if (errors.length) throw createValidationException(errors);
  return value;
}
