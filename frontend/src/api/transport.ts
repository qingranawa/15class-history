const API_ORIGIN = "https://api.invalid";

export class ApiError extends Error {
  readonly status: number;
  readonly currentRevision: number | undefined;
  readonly code: string | undefined;
  readonly reauthMethods: readonly string[] | undefined;
  readonly reauthPurpose: string | undefined;

  constructor(
    status: number,
    message: string,
    currentRevision?: number,
    code?: string,
    reauthMethods?: readonly string[],
    reauthPurpose?: string,
  ) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.currentRevision = currentRevision;
    this.code = code;
    this.reauthMethods = reauthMethods;
    this.reauthPurpose = reauthPurpose;
  }
}

export class ApiNetworkError extends Error {
  constructor(cause: unknown) {
    super("无法连接到服务，请检查网络后重试", { cause });
    this.name = "ApiNetworkError";
  }
}

export class ApiProtocolError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = "ApiProtocolError";
    this.status = status;
  }
}

interface ApiValidationIssue {
  code: string;
  path: string;
}

export class ApiResponseValidationError extends Error {
  readonly status: number;
  readonly issues: ApiValidationIssue[];

  constructor(status: number, issues: ApiValidationIssue[]) {
    super("服务返回的数据格式无效");
    this.name = "ApiResponseValidationError";
    this.status = status;
    this.issues = issues;
  }
}

export interface ApiClientOptions {
  getAccessToken?: () => string | null | undefined;
  fetcher?: typeof fetch;
}

function normalizeApiPath(path: string): string {
  let url: URL;

  try {
    url = new URL(path, API_ORIGIN);
  } catch {
    throw new TypeError("API 请求必须使用有效的同源 /api 路径");
  }

  if (
    url.origin !== API_ORIGIN ||
    !/^\/api(?:\/|$)/.test(url.pathname) ||
    url.hash
  ) {
    throw new TypeError("API 请求必须使用同源 /api 路径");
  }

  return `${url.pathname}${url.search}`;
}

function isAbortError(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "name" in error &&
    error.name === "AbortError"
  );
}

async function readPayload(response: Response): Promise<unknown> {
  const text = await response.text();
  if (!text.trim()) return undefined;

  try {
    return JSON.parse(text) as unknown;
  } catch {
    return text;
  }
}

type ErrorDecoder = (status: number, payload: unknown) => ApiError;

export function createApiTransport(
  options: ApiClientOptions = {},
  getApiError: ErrorDecoder = (status) =>
    new ApiError(status, `请求失败（HTTP ${status}）`),
) {
  const fetcher =
    options.fetcher ?? ((input, init) => globalThis.fetch(input, init));
  return async function requestApiPayload(
    path: string,
    init: RequestInit = {},
  ): Promise<{ status: number; payload: unknown }> {
    const apiPath = normalizeApiPath(path);
    const headers = new Headers(init.headers);
    headers.set("Accept", "application/json");

    // Callers provide only the session token source; auth storage and lifecycle
    // remain owned by the session layer added in the next migration batch.
    headers.delete("Authorization");
    const token = options.getAccessToken?.()?.trim();
    if (token?.startsWith("cookie-session:"))
      headers.set("X-Expected-Session", token.slice("cookie-session:".length));
    else if (token) headers.set("Authorization", `Bearer ${token}`);

    if (
      init.body !== undefined &&
      init.body !== null &&
      typeof init.body === "string" &&
      !headers.has("Content-Type")
    ) {
      headers.set("Content-Type", "application/json");
    }

    let response: Response;
    try {
      response = await fetcher(apiPath, {
        ...init,
        headers,
        cache: "no-store",
        credentials: "same-origin",
        mode: "same-origin",
      });
    } catch (error) {
      if (isAbortError(error)) throw error;
      throw new ApiNetworkError(error);
    }

    let payload: unknown;
    try {
      payload = await readPayload(response);
    } catch (error) {
      if (isAbortError(error)) throw error;
      throw new ApiNetworkError(error);
    }

    if (!response.ok) throw getApiError(response.status, payload);

    const isEmptyResponse = response.status === 204 || response.status === 205;
    const contentType = response.headers.get("content-type") ?? "";
    if (
      !isEmptyResponse &&
      !/\bapplication\/(?:[a-z0-9.+-]+\+)?json\b/i.test(contentType)
    ) {
      throw new ApiProtocolError(response.status, "服务返回了非 JSON 响应");
    }

    return { status: response.status, payload };
  };
}

const guestTransport = createApiTransport();

export function requestGuestPayload(path: string, signal?: AbortSignal) {
  return guestTransport(path, { method: "GET", ...(signal ? { signal } : {}) });
}
