import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useSyncExternalStore,
  type PropsWithChildren,
} from "react";
import {
  appSessionManager,
  type SessionManager,
  type SessionSnapshot,
} from "./session-manager";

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
  manager = appSessionManager,
}: SessionProviderProps) {
  const snapshot = useSyncExternalStore(
    manager.subscribe,
    manager.getSnapshot,
    manager.getSnapshot,
  );
  const signOut = useCallback(() => manager.signOut(), [manager]);

  useEffect(() => manager.start(), [manager]);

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
