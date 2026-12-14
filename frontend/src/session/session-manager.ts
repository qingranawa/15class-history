import type { QueryClient } from "@tanstack/react-query";
import { z } from "zod";
import { ApiError, createApiClient, type ApiClient } from "../api/client.ts";
import { appQueryClient } from "../api/query-client.ts";
import {
  appBrowserCredentials,
  type SessionCredentialStore,
} from "./browser-credentials.ts";

export {
  BrowserSessionCredentialStore,
  selectLegacyTokenKey,
  type LegacyTokenKey,
  type SessionCredentialStore,
} from "./browser-credentials.ts";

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

export interface SessionManagerOptions {
  queryClient: QueryClient;
  credentials: SessionCredentialStore;
  apiClient?: ApiClient;
  fetcher?: typeof fetch;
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
  private scopeEpoch: number;

  constructor(options: SessionManagerOptions) {
    this.queryClient = options.queryClient;
    this.credentials = options.credentials;
    this.scopeEpoch = this.credentials.scopeEpoch ?? 0;
    this.credentialToken = this.credentials.getAccessToken();
    this.currentSnapshot = Object.freeze({
      epoch: this.scopeEpoch,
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
    this.scopeEpoch = this.credentials.scopeEpoch ?? 0;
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
    const scope = this.scopeEpoch;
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
    } else if ((this.credentials.scopeEpoch ?? 0) === scope && this.credentials.getAccessToken() === token) {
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

    const token = this.credentials.getAccessToken();
    if (this.scopeEpoch !== (this.credentials.scopeEpoch ?? 0)) {
      void this.restoreSession();
    } else if (!token) {
      if (this.currentSnapshot.status !== "anonymous") this.invalidate();
    } else if (!this.initialRestoreStarted || token !== this.credentialToken) {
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
      epoch: Math.max(this.currentSnapshot.epoch + 1, this.scopeEpoch),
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
    if ((this.credentials.scopeEpoch ?? 0) !== this.scopeEpoch ||
        this.credentials.getAccessToken() !== this.credentialToken) {
      this.invalidate();
      throw abortError();
    }
    return this.credentialToken;
  }
}

export const appSessionManager = new SessionManager({
  queryClient: appQueryClient,
  credentials: appBrowserCredentials,
});
