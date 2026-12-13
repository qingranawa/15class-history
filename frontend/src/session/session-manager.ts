import type { QueryClient } from "@tanstack/react-query";
import { z } from "zod";
import { ApiError, createApiClient, type ApiClient } from "../api/client.ts";
import { appQueryClient } from "../api/query-client.ts";

export const sessionIdentitySchema = z.object({
  id: z.number().int().positive(),
  username: z.string().min(1),
  role: z.string().min(1),
  accessLevel: z.number().int().min(0).max(5),
  rosterVerified: z.boolean(),
});

export type SessionIdentity = z.infer<typeof sessionIdentitySchema>;

export type SessionStatus = "anonymous" | "restoring" | "authenticated";

export interface SessionSnapshot {
  readonly epoch: number;
  readonly identity: Readonly<SessionIdentity> | null;
  readonly status: SessionStatus;
}

export interface SessionCredentialStore {
  getAccessToken(): string | null;
  clearAccessToken(expectedToken?: string): void;
  subscribe?(listener: () => void): () => void;
}

export interface SessionManagerOptions {
  queryClient: QueryClient;
  credentials: SessionCredentialStore;
  apiClient?: ApiClient;
  fetcher?: typeof fetch;
}

export type LegacyTokenKey = "site_token" | "admin_token";

export function selectLegacyTokenKey(
  pathname: string,
  search: string,
): LegacyTokenKey {
  const params = new URLSearchParams(search);
  const isAdminEntry =
    /(?:^|\/)admin\.html$/i.test(pathname) ||
    (/(?:^|\/)editorial\.html$/i.test(pathname) &&
      params.get("embedded") === "1");
  return isAdminEntry ? "admin_token" : "site_token";
}

export class BrowserSessionCredentialStore implements SessionCredentialStore {
  private readonly tokenKey: LegacyTokenKey;

  constructor(
    tokenKey = typeof window === "undefined"
      ? "site_token"
      : selectLegacyTokenKey(window.location.pathname, window.location.search),
  ) {
    this.tokenKey = tokenKey;
  }

  getAccessToken(): string | null {
    if (typeof window === "undefined") return null;
    try {
      return window.localStorage.getItem(this.tokenKey);
    } catch {
      return null;
    }
  }

  clearAccessToken(expectedToken?: string): void {
    if (typeof window === "undefined") return;
    try {
      const storage = window.localStorage;
      if (
        expectedToken === undefined ||
        storage.getItem(this.tokenKey) === expectedToken
      ) {
        storage.removeItem(this.tokenKey);
        if (this.tokenKey === "site_token") storage.removeItem("site_user");
      }
    } catch {
      // Session state and query caches are still cleared when browser storage is unavailable.
    }
  }

  subscribe(listener: () => void): () => void {
    if (typeof window === "undefined") return () => undefined;
    const onStorage = (event: StorageEvent) => {
      try {
        if (
          event.storageArea === window.localStorage &&
          (event.key === this.tokenKey || event.key === null)
        ) {
          listener();
        }
      } catch {
        // Ignore inaccessible storage events; the active request path still fails closed.
      }
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }
}

function abortError(): Error {
  if (typeof DOMException !== "undefined") {
    return new DOMException("登录状态已变化，请重新请求", "AbortError");
  }
  const error = new Error("登录状态已变化，请重新请求");
  error.name = "AbortError";
  return error;
}

function sameIdentity(
  left: Readonly<SessionIdentity> | null,
  right: SessionIdentity | null,
): boolean {
  return (
    left === right ||
    (left !== null &&
      right !== null &&
      left.id === right.id &&
      left.username === right.username &&
      left.role === right.role &&
      left.accessLevel === right.accessLevel &&
      left.rosterVerified === right.rosterVerified)
  );
}

export function sessionQueryKey<T extends readonly unknown[]>(
  snapshot: SessionSnapshot,
  key: T,
): readonly ["session", number, ...T] {
  return ["session", snapshot.epoch, ...key];
}

export class SessionManager {
  private readonly queryClient: QueryClient;
  private readonly credentials: SessionCredentialStore;
  private readonly apiClient: ApiClient;
  private credentialToken: string | null = null;
  private epochController = new AbortController();
  private currentSnapshot: SessionSnapshot;
  private listeners = new Set<() => void>();
  private stopCredentialSubscription: (() => void) | undefined;
  private initialRestoreStarted = false;

  constructor(options: SessionManagerOptions) {
    this.queryClient = options.queryClient;
    this.credentials = options.credentials;
    this.credentialToken = this.credentials.getAccessToken();
    this.currentSnapshot = Object.freeze({
      epoch: 0,
      identity: null,
      status: this.credentialToken ? "restoring" : "anonymous",
    });
    this.apiClient =
      options.apiClient ??
      createApiClient({
        getAccessToken: () => this.getPinnedAccessToken(),
        ...(options.fetcher ? { fetcher: options.fetcher } : {}),
      });
  }

  readonly getSnapshot = (): SessionSnapshot => this.currentSnapshot;

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  isCurrent(snapshot: SessionSnapshot): boolean {
    return snapshot === this.currentSnapshot;
  }

  setIdentity(identity: SessionIdentity): SessionSnapshot {
    const parsed = sessionIdentitySchema.parse(identity);
    if (sameIdentity(this.currentSnapshot.identity, parsed)) {
      return this.currentSnapshot;
    }
    return this.rotateSession(parsed, "authenticated");
  }

  invalidate(): SessionSnapshot {
    this.credentialToken = null;
    return this.rotateSession(null, "anonymous");
  }

  async request<T>(
    snapshot: SessionSnapshot,
    path: string,
    responseSchema: z.ZodType<T>,
    init: RequestInit = {},
  ): Promise<T> {
    if (!this.isCurrent(snapshot)) throw abortError();

    const controller = new AbortController();
    const linkedSignals = [this.epochController.signal, init.signal].filter(
      (signal): signal is AbortSignal =>
        signal !== null && signal !== undefined,
    );
    const abortRequest = () => controller.abort();
    for (const signal of linkedSignals) {
      if (signal.aborted) abortRequest();
      else signal.addEventListener("abort", abortRequest, { once: true });
    }

    try {
      if (controller.signal.aborted) throw abortError();
      const result = await this.apiClient.request(path, responseSchema, {
        ...init,
        signal: controller.signal,
      });
      if (!this.isCurrent(snapshot)) throw abortError();
      this.getPinnedAccessToken();
      if (!this.isCurrent(snapshot)) throw abortError();
      return result;
    } catch (error) {
      if (this.isCurrent(snapshot) && error instanceof ApiError) {
        if (error.status === 401) {
          const expiredToken = this.credentialToken;
          const currentToken = this.credentials.getAccessToken();
          if (expiredToken) this.credentials.clearAccessToken(expiredToken);
          this.credentialToken = null;
          this.invalidate();
          if (currentToken && currentToken !== expiredToken) {
            void this.restoreSession();
          }
        } else if (
          error.status === 403 &&
          path !== "/api/auth/me" &&
          path !== "/api/auth/revoke-session"
        ) {
          await this.restoreSession();
        }
      }
      throw error;
    } finally {
      for (const signal of linkedSignals) {
        signal.removeEventListener("abort", abortRequest);
      }
    }
  }

  async restoreSession(): Promise<SessionSnapshot> {
    const token = this.credentials.getAccessToken();
    if (!token) return this.invalidate();
    this.credentialToken = token;
    const anonymous = this.rotateSession(null, "restoring");

    try {
      const identity = await this.request(
        anonymous,
        "/api/auth/me",
        sessionIdentitySchema,
      );
      if (!this.isCurrent(anonymous)) return this.currentSnapshot;
      return this.setIdentity(identity);
    } catch (error) {
      if (this.isCurrent(anonymous)) {
        if (
          typeof error === "object" &&
          error !== null &&
          "status" in error &&
          error.status === 401
        ) {
          this.credentials.clearAccessToken(token);
        }
        this.invalidate();
      }
      return this.currentSnapshot;
    }
  }

  async signOut(): Promise<boolean> {
    const snapshot = this.currentSnapshot;
    const token = this.credentials.getAccessToken();
    let serverRevoked = false;

    if (token) {
      try {
        const result = await this.request(
          snapshot,
          "/api/auth/revoke-session",
          z.object({ revoked: z.literal(true) }),
          { method: "POST" },
        );
        serverRevoked = result.revoked;
      } catch {
        // Local sign-out still clears private UI and cached data when revoke is unreachable.
      }
    }

    if (token === null) {
      if (this.isCurrent(snapshot)) this.invalidate();
    } else if (this.credentials.getAccessToken() === token) {
      this.credentials.clearAccessToken(token);
      this.invalidate();
    }
    return serverRevoked;
  }

  start(): () => void {
    if (this.stopCredentialSubscription) {
      return () => this.stop();
    }

    this.stopCredentialSubscription = this.credentials.subscribe?.(() => {
      void this.restoreSession();
    });

    if (!this.initialRestoreStarted && this.credentials.getAccessToken()) {
      this.initialRestoreStarted = true;
      void this.restoreSession();
    }

    return () => this.stop();
  }

  stop(): void {
    this.stopCredentialSubscription?.();
    this.stopCredentialSubscription = undefined;
  }

  private rotateSession(
    identity: SessionIdentity | null,
    status: SessionStatus,
  ): SessionSnapshot {
    const previousController = this.epochController;
    this.currentSnapshot = Object.freeze({
      epoch: this.currentSnapshot.epoch + 1,
      identity: identity === null ? null : Object.freeze({ ...identity }),
      status,
    });
    this.epochController = new AbortController();

    previousController.abort();
    void this.queryClient.cancelQueries().catch(() => undefined);
    this.queryClient.clear();
    for (const listener of this.listeners) listener();

    return this.currentSnapshot;
  }

  private getPinnedAccessToken(): string | null {
    if (this.credentials.getAccessToken() !== this.credentialToken) {
      this.invalidate();
      throw abortError();
    }
    return this.credentialToken;
  }
}

export const appSessionManager = new SessionManager({
  queryClient: appQueryClient,
  credentials: new BrowserSessionCredentialStore(),
});
