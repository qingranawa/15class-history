export interface SessionCredentialStore {
  readonly scopeEpoch?: number;
  getAccessToken(): string | null;
  clearAccessToken(expectedToken?: string): void;
  subscribe?(listener: () => void): () => void;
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
  private tokenKey: LegacyTokenKey;
  private scopeVersion = 0;
  private credentialVersion = 0;
  private observedToken: string | null;
  private readonly listeners = new Set<() => void>();

  constructor(
    tokenKey = typeof window === "undefined"
      ? "site_token"
      : selectLegacyTokenKey(window.location.pathname, window.location.search),
  ) {
    this.tokenKey = tokenKey;
    this.observedToken = this.getAccessToken();
  }

  get scopeEpoch() { return this.scopeVersion; }
  get credentialEpoch() { return this.credentialVersion; }

  setRoute(pathname: string, search: string): void {
    const next = selectLegacyTokenKey(pathname, search);
    if (next === this.tokenKey) { this.checkToken(); return; }
    this.tokenKey = next;
    this.scopeVersion++;
    this.observedToken = this.getAccessToken();
    this.publish();
  }

  private publish(): void {
    this.credentialVersion++;
    for (const listener of this.listeners) listener();
  }

  private checkToken(): void {
    const token = this.getAccessToken();
    if (token === this.observedToken) return;
    this.observedToken = token;
    this.publish();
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
          this.checkToken();
        }
      } catch {
        // Ignore inaccessible storage events; the active request path still fails closed.
      }
    };
    const onPageShow = () => this.checkToken();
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
