import { z } from "zod/mini";
import {
  ApiError,
  ApiResponseValidationError,
  createApiTransport,
  type ApiClientOptions,
} from "./transport.ts";
export {
  ApiError,
  ApiNetworkError,
  ApiResponseValidationError,
} from "./transport.ts";
export type { ApiClientOptions } from "./transport.ts";

const apiErrorSchema = z.looseObject({
  error: z.optional(z.string()),
  currentRevision: z.optional(z.int().check(z.nonnegative())),
  code: z.optional(z.string()),
  reauthMethods: z.optional(z.array(z.string())),
  purpose: z.optional(z.string()),
});

// Local request classification only; never sent as a credential.
export type RecentProofPurpose =
  | "publication"
  | "permission_change"
  | "data_delete"
  | "mcp_authorization"
  | "credential_change"
  | "account_metadata";
export type ApiRequestInit = RequestInit & {
  recentProofPurpose?: RecentProofPurpose;
};

export interface ApiClient {
  request<T>(
    path: string,
    responseSchema: z.ZodMiniType<T>,
    init?: ApiRequestInit,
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

  return new ApiError(
    status,
    message,
    currentRevision,
    parsed.success ? parsed.data.code : undefined,
    parsed.success ? parsed.data.reauthMethods : undefined,
    parsed.success ? parsed.data.purpose : undefined,
  );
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
