import type { QueryClient } from "@tanstack/react-query";
import { z } from "zod/mini";
import {
  ApiError,
  ApiNetworkError,
  createApiClient,
  type ApiClient,
  type ApiRequestInit,
} from "../api/client.ts";
import { appQueryClient, clearSessionQueries } from "../api/query-client.ts";
import { isStaffRole } from "./staff-roles.ts";
import {
  appBrowserCredentials,
  type SessionCredentialStore,
} from "./browser-credentials.ts";

export {
  BrowserSessionCredentialStore,
  selectLegacyTokenKey,
  type SessionCredentialStore,
} from "./browser-credentials.ts";

export const sessionIdentitySchema = z.object({
  id: z.int().check(z.positive()),
  username: z.string().check(z.minLength(1)),
  role: z.string().check(z.minLength(1)),
  accessLevel: z.int().check(z.gte(0), z.lte(5)),
  rosterVerified: z.boolean(),
});

export type SessionIdentity = z.infer<typeof sessionIdentitySchema>;

const legacyLoginResult = z.object({
  token: z.string(),
  user: z.object({ id: z.int() }),
});
const authenticatedOutcome = z.object({
  status: z.literal("authenticated"),
  user: z.object({
    id: z.int(),
    username: z.string(),
    role: z.string(),
    accessLevel: z.int(),
  }),
  session: z.object({
    id: z.string(),
    authenticatedAt: z.int(),
    expiresAt: z.int(),
    methods: z.array(z.string()),
    assurance: z.string(),
  }),
  redirectTo: z.optional(z.string()),
});
const pendingOutcome = z.object({
  status: z.union([
    z.literal("requires_factor"),
    z.literal("requires_enrollment"),
  ]),
  transactionId: z.string(),
  methods: z.array(z.string()),
  expiresAt: z.int(),
});
const authOutcomeSchema = z.union([authenticatedOutcome, pendingOutcome]);
export type AuthOutcome = z.infer<typeof authOutcomeSchema>;
const loginResult = z.union([legacyLoginResult, authOutcomeSchema]);

export type SessionStatus = "anonymous" | "restoring" | "authenticated";
export type SessionFault =
  "module" | "network" | "service" | "expired" | "scope";

export interface SessionSnapshot {
  readonly epoch: number;
  readonly identity: Readonly<SessionIdentity> | null;
  readonly status: SessionStatus;
  readonly fault?: SessionFault;
}

export interface SessionManagerOptions {
  queryClient: QueryClient;
  credentials: SessionCredentialStore;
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
  private readonly fetcher: typeof fetch | undefined;
  private credentialToken: string | null = null;
  private epochController = new AbortController();
  private currentSnapshot: SessionSnapshot;
  private listeners = new Set<() => void>();
  private stopCredentialSubscription: (() => void) | undefined;
  private initialRestoreStarted = false;
  private observedScopeEpoch: number;
  private restoring:
    | {
        token: string | null;
        scope: number | undefined;
        snapshot: SessionSnapshot;
        promise: Promise<SessionSnapshot>;
      }
    | undefined;
  private refusalCheck:
    { snapshot: SessionSnapshot; promise: Promise<void> } | undefined;

  constructor(options: SessionManagerOptions) {
    this.queryClient = options.queryClient;
    this.credentials = options.credentials;
    this.credentialToken = this.credentials.getAccessToken();
    this.observedScopeEpoch = this.credentials.scopeEpoch ?? 0;
    this.currentSnapshot = Object.freeze({
      epoch: this.credentials.scopeEpoch ?? 0,
      identity: null,
      status: this.credentialToken ? "restoring" : "anonymous",
    });
    this.fetcher = options.fetcher;
    this.apiClient = this.createClient(() => this.getPinnedAccessToken());
  }

  private createClient(getAccessToken: () => string | null): ApiClient {
    return createApiClient({
      getAccessToken,
      ...(this.fetcher ? { fetcher: this.fetcher } : {}),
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

  invalidate(fault?: SessionFault): SessionSnapshot {
    this.credentialToken = null;
    return this.rotateSession(null, "anonymous", fault);
  }

  private restoreFailed(error: unknown): SessionSnapshot {
    if (
      error instanceof ApiError &&
      (error.status === 401 || error.status === 403)
    ) {
      const token = this.credentialToken;
      if (token) this.credentials.clearAccessToken(token);
      return this.invalidate(error.status === 401 ? "expired" : "scope");
    }
    // Neither transport failure nor an invalid server response proves logout.
    // Drop all access and cached responses, retain the credential for retry.
    return this.rotateSession(
      null,
      "restoring",
      error instanceof ApiNetworkError ? "network" : "service",
    );
  }

  async request<T>(
    snapshot: SessionSnapshot,
    path: string,
    responseSchema: z.ZodMiniType<T>,
    { recentProofPurpose, ...init }: ApiRequestInit = {},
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
      if (!this.isCurrent(snapshot)) throw abortError();
      if (error instanceof ApiError) {
        this.getPinnedAccessToken();
        if (error.code === "REAUTH_REQUIRED") throw error;
        if (
          error.status === 401 &&
          ((path === "/api/auth/password" && init.method === "PUT") ||
            (path === "/api/auth/roster/unbind" && init.method === "POST") ||
            ([
              "publication",
              "permission_change",
              "data_delete",
              "mcp_authorization",
              "credential_change",
              "account_metadata",
            ].includes(recentProofPurpose ?? "") &&
              init.method === "POST" &&
              [
                "/api/auth/reauth/verify",
                "/api/auth/mfa/totp/verify",
                "/api/auth/passkeys/reauth/options",
                "/api/auth/passkeys/reauth/verify",
              ].includes(path)))
        ) {
          // A denied proof is not necessarily an expired session. Confirm the
          // pinned identity on its usual server route before keeping it.
          const identity = await this.request(
            snapshot,
            "/api/auth/me",
            sessionIdentitySchema,
            init.signal ? { signal: init.signal } : {},
          );
          if (this.isCurrent(snapshot)) this.setIdentity(identity);
          throw error;
        }
        if (error.status === 401) {
          const expiredToken = this.credentialToken;
          const currentToken = this.credentials.getAccessToken();
          if (expiredToken) this.credentials.clearAccessToken(expiredToken);
          this.credentialToken = null;
          this.invalidate("expired");
          if (currentToken && currentToken !== expiredToken) {
            void this.restoreSession();
          }
        } else if (
          error.status === 403 &&
          path !== "/api/auth/me" &&
          path !== "/api/auth/revoke-session"
        ) {
          await this.revalidateAfterRefusal(snapshot);
        }
      }
      throw error;
    } finally {
      for (const signal of linkedSignals) {
        signal.removeEventListener("abort", abortRequest);
      }
    }
  }

  private async revalidateAfterRefusal(snapshot: SessionSnapshot) {
    if (this.refusalCheck?.snapshot === snapshot)
      return this.refusalCheck.promise;
    // 多个接口同时拒绝访问时共用一次身份核验，生命周期绑定到当前会话。
    const promise = this.checkIdentityAfterRefusal(
      snapshot,
      this.epochController.signal,
    );
    const check = { snapshot, promise };
    this.refusalCheck = check;
    try {
      await promise;
    } finally {
      if (this.refusalCheck === check) this.refusalCheck = undefined;
    }
  }

  private async checkIdentityAfterRefusal(
    snapshot: SessionSnapshot,
    signal: AbortSignal,
  ) {
    // A resource may legitimately return 403 without changing who is signed
    // in. Keep the same epoch only if a fresh server identity still matches.
    try {
      const identity = await this.apiClient.request(
        "/api/auth/me",
        sessionIdentitySchema,
        { signal },
      );
      if (!this.isCurrent(snapshot)) return;
      this.getPinnedAccessToken();
      if (this.credentials.isAdminScope?.() && !isStaffRole(identity.role)) {
        const token = this.credentialToken;
        if (token) this.credentials.clearAccessToken(token);
        this.invalidate("scope");
      } else {
        this.setIdentity(identity);
      }
    } catch (error) {
      if (!this.isCurrent(snapshot) || signal.aborted) return;
      this.restoreFailed(error);
    }
  }

  signInSite(
    username: string,
    password: string,
    signal: AbortSignal,
    turnstileToken?: string,
  ): Promise<AuthOutcome | void> {
    return this.signIn("site", username, password, signal, turnstileToken);
  }

  signInAdmin(
    username: string,
    password: string,
    signal: AbortSignal,
    turnstileToken?: string,
  ): Promise<AuthOutcome | void> {
    return this.signIn("admin", username, password, signal, turnstileToken);
  }

  private async signIn(
    scope: "site" | "admin",
    username: string,
    password: string,
    signal: AbortSignal,
    turnstileToken?: string,
  ): Promise<AuthOutcome | void> {
    const credentials = this.credentials;
    const correctScope = () =>
      scope === "admin"
        ? credentials.isAdminScope?.()
        : credentials.isSiteScope?.();
    const replace =
      scope === "admin"
        ? credentials.replaceAdminToken
        : credentials.replaceSiteToken;
    if (!correctScope() || !replace)
      throw new Error("当前页面不接受此账户入口");
    const previousToken = this.credentials.getAccessToken();
    const previousEpoch = this.credentials.scopeEpoch;
    const previousSnapshot = this.currentSnapshot;
    const stillCurrent = () =>
      !signal.aborted &&
      correctScope() &&
      this.credentials.scopeEpoch === previousEpoch &&
      this.isCurrent(previousSnapshot) &&
      this.credentials.getAccessToken() === previousToken;

    const outcome = await this.createClient(() => null).request(
      "/api/auth/login",
      loginResult,
      {
        method: "POST",
        body: JSON.stringify({ username, password, turnstileToken }),
        signal,
      },
    );
    if (!stillCurrent()) throw abortError();
    if ("status" in outcome) {
      if (outcome.status === "authenticated")
        await this.completeAuthentication(outcome);
      return outcome;
    }
    const { token, user } = outcome;
    const identity = await this.createClient(() => token).request(
      "/api/auth/me",
      sessionIdentitySchema,
      { signal },
    );
    if (identity.id !== user.id || identity.username !== username)
      throw new Error("登录身份核对失败");
    if (!stillCurrent()) throw abortError();
    if (scope === "admin" && !isStaffRole(identity.role))
      throw new ApiError(403, "管理系统仅限编纂委员访问");
    if (!replace.call(credentials, previousToken, token)) {
      throw new Error("浏览器无法保存登录状态");
    }
    this.credentialToken = token;
    this.initialRestoreStarted = true;
    this.rotateSession(identity, "authenticated");
  }

  async completeAuthentication(outcome: AuthOutcome): Promise<void> {
    if (outcome.status !== "authenticated") return;
    const marker = "cookie-session:" + outcome.session.id;
    const prior = this.credentials.getAccessToken();
    const epoch = this.credentials.scopeEpoch;
    const snapshot = this.currentSnapshot;
    const identity = await this.createClient(() => marker).request(
      "/api/auth/me",
      sessionIdentitySchema,
    );
    if (
      identity.id !== outcome.user.id ||
      identity.username !== outcome.user.username
    )
      throw new Error("登录身份核对失败");
    if (
      this.credentials.getAccessToken() !== prior ||
      this.credentials.scopeEpoch !== epoch ||
      !this.isCurrent(snapshot)
    )
      throw abortError();
    if (this.credentials.isAdminScope?.() && !isStaffRole(identity.role))
      throw new ApiError(403, "管理系统仅限编纂委员访问");
    const replace = this.credentials.isAdminScope?.()
      ? this.credentials.replaceAdminToken
      : this.credentials.replaceSiteToken;
    if (!replace?.call(this.credentials, prior, marker))
      throw new Error("浏览器无法保存会话标识");
    this.credentialToken = marker;
    this.initialRestoreStarted = true;
    this.rotateSession(identity, "authenticated");
  }

  // Explicit return hint is not authentication: verify the server's concrete
  // interactive session and then its existing session-bound identity policy.
  async restoreReturnedSession(signal: AbortSignal): Promise<SessionSnapshot> {
    if (signal.aborted || !this.credentials.isSiteScope?.()) throw abortError();
    const prior = this.credentials.getAccessToken();
    const epoch = this.credentials.scopeEpoch;
    this.observedScopeEpoch = epoch ?? 0;
    this.credentialToken = prior;
    const restoring = this.rotateSession(null, "restoring");
    const sameScope = () =>
      this.credentials.isSiteScope?.() &&
      this.credentials.scopeEpoch === epoch &&
      this.credentials.getAccessToken() === prior &&
      this.isCurrent(restoring);
    const stillCurrent = () => !signal.aborted && sameScope();
    try {
      const { session } = await this.createClient(() => null).request(
        "/api/auth/security",
        z.object({ session: z.object({ id: z.uuid() }) }),
        { signal },
      );
      if (!stillCurrent()) throw abortError();
      const marker = "cookie-session:" + session.id;
      const identity = await this.createClient(() => marker).request(
        "/api/auth/me",
        sessionIdentitySchema,
        { signal },
      );
      if (!stillCurrent()) throw abortError();
      if (!this.credentials.replaceSiteToken?.(prior, marker))
        throw new Error("浏览器无法保存会话标识");
      this.credentialToken = marker;
      this.initialRestoreStarted = true;
      return this.rotateSession(identity, "authenticated");
    } catch (error) {
      if (stillCurrent()) this.restoreFailed(error);
      else if (signal.aborted && sameScope()) this.invalidate();
      throw error;
    }
  }

  replaceCurrentToken(nextToken: string): void {
    if (
      this.currentSnapshot.status !== "authenticated" ||
      !this.currentSnapshot.identity
    )
      throw new Error("当前会话不可更新");
    const previous = this.getPinnedAccessToken();
    const replace = this.credentials.isAdminScope?.()
      ? this.credentials.replaceAdminToken
      : this.credentials.replaceSiteToken;
    if (!previous || !replace?.call(this.credentials, previous, nextToken)) {
      throw new Error("浏览器无法保存登录状态");
    }
    this.credentialToken = nextToken;
    // The previous server credential is now revoked. Abort its in-flight
    // requests and retire its cache before any old 401 can clear the new token.
    this.rotateSession(this.currentSnapshot.identity, "authenticated");
  }

  async restoreSession(): Promise<SessionSnapshot> {
    const token = this.credentials.getAccessToken();
    const scope = this.credentials.scopeEpoch;
    const previous = this.restoring;
    if (
      previous &&
      previous.token === token &&
      previous.scope === scope &&
      previous.snapshot === this.currentSnapshot
    )
      return previous.promise;
    const promise = this.restoreCurrentSession();
    const restore = { token, scope, snapshot: this.currentSnapshot, promise };
    this.restoring = restore;
    try {
      return await promise;
    } finally {
      if (this.restoring === restore) this.restoring = undefined;
    }
  }

  private async restoreCurrentSession(): Promise<SessionSnapshot> {
    this.observedScopeEpoch = this.credentials.scopeEpoch ?? 0;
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
      if (this.credentials.isAdminScope?.() && !isStaffRole(identity.role)) {
        this.credentials.clearAccessToken(token);
        return this.invalidate("scope");
      }
      return this.setIdentity(identity);
    } catch (error) {
      return this.isCurrent(anonymous)
        ? this.restoreFailed(error)
        : this.currentSnapshot;
    }
  }

  async signOut(snapshot = this.currentSnapshot): Promise<boolean> {
    if (!this.isCurrent(snapshot)) return false;
    if ((this.credentials.scopeEpoch ?? 0) !== this.observedScopeEpoch) {
      void this.restoreSession();
      return false;
    }

    // Retire the displayed session synchronously, even if the network stalls.
    const token = this.credentialToken;
    if (token) this.credentials.clearAccessToken(token);
    const signedOut = this.invalidate();
    if (!token) return false;

    // A same-document login can replace storage before its notification arrives.
    const replacement = this.credentials.getAccessToken();
    if (replacement && replacement !== token) void this.restoreSession();

    // Revocation must neither inherit a new credential nor run its 401/403 hooks.
    try {
      const result = await this.createClient(() => token).request(
        token?.startsWith("cookie-session:")
          ? "/api/auth/sessions/logout"
          : "/api/auth/revoke-session",
        z.object({ revoked: z.literal(true) }),
        { method: "POST", keepalive: true },
      );
      return this.isCurrent(signedOut) && result.revoked;
    } catch {
      return false;
    }
  }

  start(): () => void {
    if (this.stopCredentialSubscription) {
      return () => this.stop();
    }

    this.stopCredentialSubscription = this.credentials.subscribe?.((reason) => {
      const epoch = this.credentials.scopeEpoch ?? 0;
      const scopeChanged = epoch !== this.observedScopeEpoch;
      this.observedScopeEpoch = epoch;
      if (
        !reason ||
        reason === "resume" ||
        scopeChanged ||
        this.credentials.getAccessToken() !== this.credentialToken
      ) {
        void this.restoreSession();
      }
    });

    const token = this.credentials.getAccessToken();
    if (this.observedScopeEpoch !== (this.credentials.scopeEpoch ?? 0)) {
      this.initialRestoreStarted = true;
      void this.restoreSession();
    } else if (!token) {
      if (
        this.currentSnapshot.status !== "anonymous" ||
        this.currentSnapshot.epoch < (this.credentials.scopeEpoch ?? 0)
      )
        this.invalidate();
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
    fault?: SessionFault,
  ): SessionSnapshot {
    const previousController = this.epochController;
    this.currentSnapshot = Object.freeze({
      epoch: Math.max(
        this.currentSnapshot.epoch + 1,
        this.credentials.scopeEpoch ?? 0,
      ),
      identity: identity === null ? null : Object.freeze({ ...identity }),
      status,
      ...(fault ? { fault } : {}),
    });
    this.epochController = new AbortController();

    previousController.abort();
    clearSessionQueries(this.queryClient);
    for (const listener of this.listeners) listener();

    return this.currentSnapshot;
  }

  private getPinnedAccessToken(): string | null {
    if ((this.credentials.scopeEpoch ?? 0) !== this.observedScopeEpoch) {
      // A stopped or not-yet-subscribed manager still cannot use a lease
      // captured in another scope, even when those stored values coincide.
      void this.restoreSession();
      throw abortError();
    }
    if (this.credentials.getAccessToken() !== this.credentialToken) {
      if (this.credentials.refreshAccessToken) {
        this.rotateSession(null, "restoring");
        this.credentials.refreshAccessToken();
      } else {
        this.invalidate();
      }
      throw abortError();
    }
    return this.credentialToken;
  }
}

export const appSessionManager = new SessionManager({
  queryClient: appQueryClient,
  credentials: appBrowserCredentials,
});
