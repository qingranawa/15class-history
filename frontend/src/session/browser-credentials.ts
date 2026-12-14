import { editorialEntryMode, isLegacyPagePath } from "../app/legacy-routing.ts";

export interface SessionCredentialStore {
  readonly scopeEpoch?: number;
  getAccessToken(): string | null;
  clearAccessToken(expectedToken?: string): void;
  isSiteScope?(): boolean;
  isAdminScope?(): boolean;
  replaceSiteToken?(previousToken: string | null, nextToken: string): boolean;
  replaceAdminToken?(previousToken: string | null, nextToken: string): boolean;
  subscribe?(listener: () => void): () => void;
}

export type LegacyTokenKey = "site_token" | "admin_token";

export function selectLegacyTokenKey(
  pathname: string,
  search: string,
): LegacyTokenKey {
  return isLegacyPagePath(pathname, "admin.html") || editorialEntryMode(pathname, search) === "embedded"
    ? "admin_token" : "site_token";
}

export class BrowserSessionCredentialStore implements SessionCredentialStore {
  private tokenKey: LegacyTokenKey;
  private scopeVersion = 0;
  private readonly listeners = new Set<() => void>();

  constructor(
    tokenKey = typeof window === "undefined"
      ? "site_token"
      : selectLegacyTokenKey(window.location.pathname, window.location.search),
  ) {
    this.tokenKey = tokenKey;
  }

  get scopeEpoch(): number {
    return this.scopeVersion;
  }

  setRoute(pathname: string, search: string): void {
    const next = selectLegacyTokenKey(pathname, search);
    if (next === this.tokenKey) return;
    // Separate scopes even if their tokens are equal or both are absent.
    this.tokenKey = next;
    this.scopeVersion++;
    for (const listener of this.listeners) listener();
  }

  getAccessToken(): string | null {
    if (typeof window === "undefined") return null;
    try {
      return window.localStorage.getItem(this.tokenKey);
    } catch {
      return null;
    }
  }

  isSiteScope(): boolean {
    return this.tokenKey === "site_token";
  }

  // Browser sign-in never creates or replaces an administrative credential.
  replaceSiteToken(previousToken: string | null, nextToken: string): boolean {
    if (!this.isSiteScope() || typeof window === "undefined") return false;
    try {
      const storage = window.localStorage;
      if (storage.getItem("site_token") !== previousToken) return false;
      storage.removeItem("site_user");
      storage.setItem("site_token", nextToken);
      return true;
    } catch {
      return false;
    }
  }

  isAdminScope(): boolean {
    return this.tokenKey === "admin_token";
  }

  replaceAdminToken(previousToken: string | null, nextToken: string): boolean {
    if (!this.isAdminScope() || typeof window === "undefined") return false;
    try {
      const storage = window.localStorage;
      if (storage.getItem("admin_token") !== previousToken) return false;
      storage.setItem("admin_token", nextToken);
      return true;
    } catch {
      return false;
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
    const onPageShow = (event: PageTransitionEvent) => {
      if (event.persisted) listener();
    };
    this.listeners.add(listener);
    window.addEventListener("storage", onStorage);
    window.addEventListener("pageshow", onPageShow);
    return () => {
      this.listeners.delete(listener);
      window.removeEventListener("storage", onStorage);
      window.removeEventListener("pageshow", onPageShow);
    };
  }
}

export const appBrowserCredentials = new BrowserSessionCredentialStore();
