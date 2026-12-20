import { editorialEntryMode, isLegacyPagePath } from "../app/legacy-routing.ts";

export type CredentialChange = "scope" | "token" | "resume";

export interface SessionCredentialStore {
  readonly scopeEpoch?: number;
  getAccessToken(): string | null;
  clearAccessToken(expectedToken?: string): void;
  isSiteScope?(): boolean;
  isAdminScope?(): boolean;
  replaceSiteToken?(previousToken: string | null, nextToken: string): boolean;
  replaceAdminToken?(previousToken: string | null, nextToken: string): boolean;
  subscribe?(listener: (reason?: CredentialChange) => void): () => void;
  refreshAccessToken?(): void;
}

export type LegacyTokenKey = "site_token" | "admin_token";

export function selectLegacyTokenKey(
  pathname: string,
  search: string,
): LegacyTokenKey {
  return /^\/admin\/?$/.test(pathname) ||
    isLegacyPagePath(pathname, "admin.html") ||
    editorialEntryMode(pathname, search) === "embedded"
    ? "admin_token"
    : "site_token";
}

export class BrowserSessionCredentialStore implements SessionCredentialStore {
  private tokenKey: LegacyTokenKey;
  private scopeVersion = 0;
  private credentialVersion = 0;
  private observedToken: string | null;
  private readonly listeners = new Set<(reason?: CredentialChange) => void>();

  constructor(
    tokenKey = typeof window === "undefined"
      ? "site_token"
      : selectLegacyTokenKey(window.location.pathname, window.location.search),
  ) {
    this.tokenKey = tokenKey;
    this.observedToken = this.getAccessToken();
  }

  get scopeEpoch(): number {
    return this.scopeVersion;
  }

  get credentialEpoch(): number {
    return this.credentialVersion;
  }

  private emit(reason: CredentialChange): void {
    for (const listener of this.listeners) listener(reason);
  }

  private checkToken(): boolean {
    const token = this.getAccessToken();
    if (token === this.observedToken) return false;
    this.observedToken = token;
    this.credentialVersion++;
    this.emit("token");
    return true;
  }

  refreshAccessToken(): void {
    // Give a signing operation time to publish its already verified identity
    // before observers react to its own write to storage.
    queueMicrotask(() => this.checkToken());
  }

  setRoute(pathname: string, search: string): void {
    const next = selectLegacyTokenKey(pathname, search);
    if (next === this.tokenKey) {
      this.checkToken();
      return;
    }
    // Separate scopes even if their tokens are equal or both are absent.
    this.tokenKey = next;
    this.scopeVersion++;
    this.credentialVersion++;
    this.observedToken = this.getAccessToken();
    this.emit("scope");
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
      this.refreshAccessToken();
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
      this.refreshAccessToken();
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
        this.refreshAccessToken();
      }
    } catch {
      // Session state and query caches are still cleared when browser storage is unavailable.
    }
  }

  subscribe(listener: (reason?: CredentialChange) => void): () => void {
    if (typeof window === "undefined") return () => undefined;
    const onStorage = (event: StorageEvent) => {
      try {
        if (
          event.storageArea === window.localStorage &&
          (event.key === this.tokenKey || event.key === null)
        ) {
          this.checkToken();
        }
      } catch {
        // Ignore inaccessible storage events; the active request path still fails closed.
      }
    };
    const onPageShow = (event: PageTransitionEvent) => {
      if (event.persisted && !this.checkToken()) listener("resume");
    };
    const onFocus = () => this.checkToken();
    this.listeners.add(listener);
    window.addEventListener("storage", onStorage);
    window.addEventListener("pageshow", onPageShow);
    window.addEventListener("focus", onFocus);
    return () => {
      this.listeners.delete(listener);
      window.removeEventListener("storage", onStorage);
      window.removeEventListener("pageshow", onPageShow);
      window.removeEventListener("focus", onFocus);
    };
  }
}

export const appBrowserCredentials = new BrowserSessionCredentialStore();
