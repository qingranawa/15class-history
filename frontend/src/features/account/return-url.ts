import { editorialEntryMode, getLegacyPage } from "../../app/legacy-routing.ts";

const canonicalReturnPaths = new Set([
  "/account",
  "/guide",
  "/contribute",
  "/joinus",
  "/joinus/apply",
  "/principle",
  "/submit",
]);

export function accountReturnPath(value: unknown, current: string): string {
  if (typeof value !== "string" || !value || value !== value.trim() ||
      /[\\\u0000-\u0020\u007f]/.test(value) || value.startsWith("//")) return "/";
  try {
    const source = new URL(current);
    const destination = new URL(value, source);
    if (
      destination.origin !== source.origin ||
      !/^https?:$/.test(destination.protocol) ||
      destination.username ||
      destination.password
    )
      return "/";
    const page = destination.pathname.replace(/^\/history\//, "/").slice(1);
    if (page === "login.html") return "/";
    // A normal sign-in may return to the user's own editorial work only.
    // The embedded management mode keeps its separate account entry.
    if (destination.pathname === "/editorial" || page === "editorial.html") {
      return editorialEntryMode(destination.pathname, destination.search) ===
        "own"
        ? destination.pathname + destination.search + destination.hash
        : "/";
    }
    if (destination.pathname === "/authorize-agent") {
      const parameters = destination.searchParams;
      return [...parameters.keys()].length === 1 &&
        /^[0-9a-f]{64}$/.test(parameters.get("request") || "") &&
        !destination.hash
        ? destination.pathname + destination.search
        : "/";
    }
    if (/^\/joinus\/apply\/APP-[a-f0-9-]{36}$/i.test(destination.pathname)) {
      return destination.pathname;
    }
    if (canonicalReturnPaths.has(destination.pathname)) {
      return destination.pathname + destination.search + destination.hash;
    }
    if (
      page === "account.html" &&
      (destination.pathname === "/account.html" ||
        destination.pathname === "/history/account.html")
    ) {
      return "/account" + destination.search + destination.hash;
    }
    // Preserve supported app entries and URL state; never send users to
    // same-origin API/auth endpoints or arbitrary paths after sign-in.
    if (page && page !== "index.html" && !getLegacyPage(page)) return "/";
    return destination.pathname + destination.search + destination.hash;
  } catch {
    return "/";
  }
}

// The primary and alternate domains have separate browser credential stores.
// Never send a session bearer to the other origin to manage public OAuth grants.
export function publicOAuthCanonicalManagement(hostname: string): string | null {
  return hostname === "history.qing-ran.cn"
    ? "https://history.qingran.vip/account"
    : null;
}
