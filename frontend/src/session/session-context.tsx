import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  useSyncExternalStore,
  type PropsWithChildren,
} from "react";
import type { ApiClient } from "../api/client";
import { resetLoadedAppQueries } from "../api/query-reset";
import { appBrowserCredentials } from "./browser-credentials";
import type {
  AuthOutcome,
  SessionManager,
  SessionSnapshot,
} from "./session-manager";

const anonymous: SessionSnapshot = {
  epoch: 0,
  identity: null,
  status: "anonymous",
};
const getAnonymous = () => anonymous;
let startupSnapshot = anonymous;

// Keep the anonymous path scoped without importing the session runtime.
function getStartupSnapshot(): SessionSnapshot {
  const epoch = appBrowserCredentials.credentialEpoch;
  const status = appBrowserCredentials.getAccessToken()
    ? "restoring"
    : "anonymous";
  if (startupSnapshot.epoch !== epoch || startupSnapshot.status !== status) {
    startupSnapshot = { epoch, status, identity: null };
  }
  return startupSnapshot;
}

const subscribeToCredentials = (listener: () => void) =>
  appBrowserCredentials.subscribe(() => {
    resetLoadedAppQueries();
    listener();
  });

export interface SessionContextValue {
  snapshot: SessionSnapshot;
  request: ApiClient["request"] | null;
  signInSite(
    username: string,
    password: string,
    signal: AbortSignal,
    turnstileToken?: string,
  ): Promise<AuthOutcome | void>;
  signInAdmin(
    username: string,
    password: string,
    signal: AbortSignal,
    turnstileToken?: string,
  ): Promise<AuthOutcome | void>;
  completeAuthentication(outcome: AuthOutcome): Promise<void>;
  restoreReturnedSession(signal: AbortSignal): Promise<void>;
  signOut(): Promise<boolean>;
  retryRestore(): void;
  replaceCurrentToken(nextToken: string): void;
}

const SessionContext = createContext<SessionContextValue | null>(null);

export interface SessionProviderProps extends PropsWithChildren {
  manager?: SessionManager;
}

export function SessionProvider({ children, manager }: SessionProviderProps) {
  const [loadedManager, setLoadedManager] = useState<SessionManager | null>(
    null,
  );
  const [retryCount, setRetryCount] = useState(0);
  const [failedAttempt, setFailedAttempt] = useState<string | null>(null);
  const [requestedRuntime, setRequestedRuntime] = useState(false);
  const activeManager = manager ?? loadedManager;
  const snapshot = useSyncExternalStore(
    activeManager?.subscribe ?? subscribeToCredentials,
    activeManager?.getSnapshot ?? getStartupSnapshot,
    getAnonymous,
  );
  const hasCredential = snapshot.status === "restoring";
  const attempt = `${snapshot.epoch}:${retryCount}`;

  useEffect(() => {
    if (activeManager || (!hasCredential && !requestedRuntime)) return;
    let cancelled = false;
    void import("./session-manager").then(
      ({ appSessionManager }) => {
        if (!cancelled) setLoadedManager(appSessionManager);
      },
      () => {
        if (!cancelled) setFailedAttempt(attempt);
      },
    );
    return () => {
      cancelled = true;
    };
  }, [activeManager, hasCredential, requestedRuntime, attempt]);

  const retryRestore = useCallback(() => {
    if (activeManager) {
      void activeManager.restoreSession();
      return;
    }
    setRequestedRuntime(true);
    setRetryCount((count) => count + 1);
  }, [activeManager]);

  const managerForSignIn = useCallback(
    async (signal: AbortSignal) => {
      if (activeManager) return activeManager;
      try {
        return (await import("./session-manager")).appSessionManager;
      } catch (error) {
        if (!signal.aborted) setFailedAttempt(attempt);
        throw error;
      }
    },
    [activeManager, attempt],
  );

  useEffect(() => activeManager?.start(), [activeManager]);

  const signInSite = useCallback(
    async (
      username: string,
      password: string,
      signal: AbortSignal,
      turnstileToken?: string,
    ) => {
      const signingManager = await managerForSignIn(signal);
      if (signal.aborted) throw new DOMException("请求已取消", "AbortError");
      const outcome = await signingManager.signInSite(
        username,
        password,
        signal,
        turnstileToken,
      );
      if (!activeManager && !signal.aborted) setLoadedManager(signingManager);
      return outcome;
    },
    [activeManager, managerForSignIn],
  );

  const signInAdmin = useCallback(
    async (
      username: string,
      password: string,
      signal: AbortSignal,
      turnstileToken?: string,
    ) => {
      const signingManager = await managerForSignIn(signal);
      if (signal.aborted) throw new DOMException("请求已取消", "AbortError");
      const outcome = await signingManager.signInAdmin(
        username,
        password,
        signal,
        turnstileToken,
      );
      if (!activeManager && !signal.aborted) setLoadedManager(signingManager);
      return outcome;
    },
    [activeManager, managerForSignIn],
  );

  const completeAuthentication = useCallback(
    async (outcome: AuthOutcome) => {
      const signingManager = await managerForSignIn(
        new AbortController().signal,
      );
      await signingManager.completeAuthentication(outcome);
      if (!activeManager) setLoadedManager(signingManager);
    },
    [activeManager, managerForSignIn],
  );

  const restoreReturnedSession = useCallback(
    async (signal: AbortSignal) => {
      const returningManager = await managerForSignIn(signal);
      if (signal.aborted) throw new DOMException("请求已取消", "AbortError");
      await returningManager.restoreReturnedSession(signal);
      if (!activeManager && !signal.aborted) setLoadedManager(returningManager);
    },
    [activeManager, managerForSignIn],
  );

  const signOut = useCallback(
    () => activeManager?.signOut(snapshot) ?? Promise.resolve(false),
    [activeManager, snapshot],
  );

  const replaceCurrentToken = useCallback(
    (nextToken: string) => {
      if (!activeManager) throw new Error("当前会话不可更新");
      activeManager.replaceCurrentToken(nextToken);
    },
    [activeManager],
  );

  const request = useMemo<ApiClient["request"] | null>(
    () =>
      activeManager && snapshot.status === "authenticated"
        ? (path, schema, init) =>
            activeManager.request(snapshot, path, schema, init)
        : null,
    [activeManager, snapshot],
  );

  const value = useMemo<SessionContextValue>(
    () => ({
      snapshot:
        !activeManager && failedAttempt === attempt
          ? { ...snapshot, fault: "module" }
          : snapshot,
      request,
      signInSite,
      signInAdmin,
      completeAuthentication,
      restoreReturnedSession,
      signOut,
      retryRestore,
      replaceCurrentToken,
    }),
    [
      activeManager,
      attempt,
      failedAttempt,
      request,
      retryRestore,
      snapshot,
      signInSite,
      signInAdmin,
      completeAuthentication,
      restoreReturnedSession,
      signOut,
      replaceCurrentToken,
    ],
  );

  return (
    <SessionContext.Provider value={value}>{children}</SessionContext.Provider>
  );
}

export function useSession(): SessionContextValue {
  const session = useContext(SessionContext);
  if (!session) {
    throw new Error("useSession must be used within SessionProvider");
  }
  return session;
}
