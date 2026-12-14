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
import { appBrowserCredentials } from "./browser-credentials";
import type { SessionManager, SessionSnapshot } from "./session-manager";

const anonymous: SessionSnapshot = {
  epoch: 0,
  identity: null,
  status: "anonymous",
};
const restoring: SessionSnapshot = { ...anonymous, status: "restoring" };
const getAnonymous = () => anonymous;
const getRestoring = () => restoring;
const emptySubscription = () => () => undefined;
const noCredential = () => false;
const hasBrowserCredential = () =>
  Boolean(appBrowserCredentials.getAccessToken());
const subscribeToCredentials = (listener: () => void) =>
  appBrowserCredentials.subscribe(listener);

export interface SessionContextValue {
  snapshot: SessionSnapshot;
  signOut(): Promise<boolean>;
}

const SessionContext = createContext<SessionContextValue | null>(null);

export interface SessionProviderProps extends PropsWithChildren {
  manager?: SessionManager;
}

export function SessionProvider({
  children,
  manager,
}: SessionProviderProps) {
  const [loadedManager, setLoadedManager] = useState<SessionManager | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const activeManager = manager ?? loadedManager;
  const hasCredential = useSyncExternalStore(
    activeManager ? emptySubscription : subscribeToCredentials,
    activeManager ? noCredential : hasBrowserCredential,
    noCredential,
  );
  const snapshot = useSyncExternalStore(
    activeManager?.subscribe ?? emptySubscription,
    activeManager?.getSnapshot ??
      (hasCredential && !loadFailed ? getRestoring : getAnonymous),
    getAnonymous,
  );

  useEffect(() => {
    if (activeManager) return;
    if (!hasCredential) {
      setLoadFailed(false);
      return;
    }
    let cancelled = false;
    void import("./session-manager").then(
      ({ appSessionManager }) => {
        if (!cancelled) setLoadedManager(appSessionManager);
      },
      () => {
        if (!cancelled) setLoadFailed(true);
      },
    );
    return () => {
      cancelled = true;
    };
  }, [activeManager, hasCredential]);

  useEffect(() => activeManager?.start(), [activeManager]);

  const signOut = useCallback(
    () => activeManager?.signOut() ?? Promise.resolve(false),
    [activeManager],
  );

  const value = useMemo(() => ({ snapshot, signOut }), [snapshot, signOut]);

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
