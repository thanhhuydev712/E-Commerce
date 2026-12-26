import { applyDecorators, type Type } from '@nestjs/common';
import {
  ApiExtraModels,
  ApiResponse,
  getSchemaPath,
  ApiProperty,
} from '@nestjs/swagger';
export class MessageDto {
  @ApiProperty() message: string;
}
export function ApiData(
  type: Type<unknown>,
  status = 200,
  array = false,
  alternative?: Type<unknown>,
) {
  return applyDecorators(
    ApiExtraModels(type, ...(alternative ? [alternative] : [])),
    ApiResponse({
      status,
      schema: {
        type: 'object',
        required: ['data', 'meta'],
        properties: {
          data: alternative
            ? {
                oneOf: [type, alternative].map((model) => ({
                  $ref: getSchemaPath(model),
                })),
              }
            : array
              ? { type: 'array', items: { $ref: getSchemaPath(type) } }
              : { $ref: getSchemaPath(type) },
          meta: {
            type: 'object',
            required: ['requestId'],
            properties: { requestId: { type: 'string', format: 'uuid' } },
          },
        },
      },
    }),
  );
}
