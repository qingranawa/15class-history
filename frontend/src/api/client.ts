import { z } from "zod/mini";
import { ApiError, ApiResponseValidationError, createApiTransport, type ApiClientOptions } from "./transport.ts";
export { ApiError, ApiNetworkError, ApiProtocolError, ApiResponseValidationError } from "./transport.ts";
export type { ApiClientOptions, ApiValidationIssue } from "./transport.ts";

const apiErrorSchema = z.looseObject({
  error: z.optional(z.string()),
  currentRevision: z.optional(z.int().check(z.nonnegative())),
});

export interface ApiClient {
  request<T>(
    path: string,
    responseSchema: z.ZodMiniType<T>,
    init?: RequestInit,
  ): Promise<T>;
}

function getApiError(status: number, payload: unknown): ApiError {
  const parsed = apiErrorSchema.safeParse(payload);
  const message = parsed.success
    ? (parsed.data.error ?? `请求失败（HTTP ${status}）`)
    : `请求失败（HTTP ${status}）`;
  const currentRevision = parsed.success
    ? parsed.data.currentRevision
    : undefined;

  return new ApiError(status, message, currentRevision);
}

export function createApiClient(options: ApiClientOptions = {}): ApiClient {
  const requestPayload = createApiTransport(options, getApiError);
  return {
    async request<T>(
      path: string,
      responseSchema: z.ZodMiniType<T>,
      init: RequestInit = {},
    ): Promise<T> {
      const { status, payload } = await requestPayload(path, init);
      const parsed = responseSchema.safeParse(payload);
      if (!parsed.success) {
        throw new ApiResponseValidationError(
          status,
          parsed.error.issues.map((issue) => ({
            code: issue.code,
            path: issue.path.map(String).join("."),
          })),
        );
      }

      return parsed.data;
    },
  };
}
