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
import { resetLoadedAppQueries } from "../api/query-reset";
import { appBrowserCredentials } from "./browser-credentials";
import type { SessionManager, SessionSnapshot } from "./session-manager";

const anonymous: SessionSnapshot = {
  epoch: 0,
  identity: null,
  status: "anonymous",
};
const getAnonymous = () => anonymous;
let startupSnapshot = anonymous;
function getStartupSnapshot(): SessionSnapshot {
  const epoch = appBrowserCredentials.credentialEpoch;
  const status = appBrowserCredentials.getAccessToken() ? "restoring" : "anonymous";
  if (startupSnapshot.epoch !== epoch || startupSnapshot.status !== status) {
    startupSnapshot = { epoch, status, identity: null };
  }
  return startupSnapshot;
}
const subscribeToCredentials = (listener: () => void) =>
  appBrowserCredentials.subscribe(() => { resetLoadedAppQueries(); listener(); });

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
  const [failedEpoch, setFailedEpoch] = useState<number | null>(null);
  const activeManager = manager ?? loadedManager;
  const snapshot = useSyncExternalStore(
    activeManager?.subscribe ?? subscribeToCredentials,
    activeManager?.getSnapshot ?? getStartupSnapshot,
    getAnonymous,
  );
  const hasCredential = snapshot.status === "restoring";
  const epoch = snapshot.epoch;

  useEffect(() => {
    if (activeManager || !hasCredential) return;
    let cancelled = false;
    void import("./session-manager").then(
      ({ appSessionManager }) => {
        if (!cancelled) setLoadedManager(appSessionManager);
      },
      () => {
        if (!cancelled) setFailedEpoch(epoch);
      },
    );
    return () => {
      cancelled = true;
    };
  }, [activeManager, hasCredential, epoch]);

  useEffect(() => activeManager?.start(), [activeManager]);

  const signOut = useCallback(
    () => activeManager?.signOut() ?? Promise.resolve(false),
    [activeManager],
  );

  const value = useMemo(() => ({
    snapshot: !activeManager && failedEpoch === snapshot.epoch
      ? { ...snapshot, status: "anonymous" as const } : snapshot,
    signOut,
  }), [activeManager, failedEpoch, snapshot, signOut]);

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
