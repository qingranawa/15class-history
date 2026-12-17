import { getLegacyPage } from "@/app/legacy-routing";

export function accountReturnPath(value: unknown, current: string): string {
  if (typeof value !== "string" || !value || value !== value.trim() ||
      /[\\\u0000-\u0020\u007f]/.test(value) || value.startsWith("//")) return "/";
  try {
    const source = new URL(current);
    const destination = new URL(value, source);
    if (destination.origin !== source.origin || !/^https?:$/.test(destination.protocol) ||
        destination.username || destination.password) return "/";
    const page = destination.pathname.replace(/^\/history\//, "/").slice(1);
    if (page === "login.html") return "/";
    if (destination.pathname === "/account") {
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
