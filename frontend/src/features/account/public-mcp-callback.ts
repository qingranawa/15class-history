import { isNativeLoopbackCallback } from "./native-loopback";

// Preflight the same exact callback shape as the public registration route.
// Never resolve, probe or "fix" the client's URL: the server is authoritative.
export function publicMcpCallbackKind(value: string): "native" | "web" | null {
  if (isNativeLoopbackCallback(value)) return "native";
  if (
    value.length > 1024 ||
    !/^https:\/\/[a-z0-9.-]+\/[A-Za-z0-9._~/-]*$/.test(value)
  )
    return null;
  try {
    const url = new URL(value);
    if (url.href !== value || url.port || url.pathname.includes("//"))
      return null;
    const labels = url.hostname.split(".");
    if (
      labels.length < 2 ||
      url.hostname.length > 253 ||
      !/^[a-z]{2,63}$/.test(labels.at(-1) ?? "") ||
      labels.some(
        (label) =>
          !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label) ||
          label.startsWith("xn--"),
      )
    )
      return null;
    const excludedHosts = [
      "localhost",
      "local",
      "internal",
      "lan",
      "home",
      "test",
      "invalid",
      "onion",
      "example",
      "arpa",
      "qingran.vip",
      "qing-ran.cn",
      "15class-history.pages.dev",
      "15class-history-react-preview.pages.dev",
    ];
    return excludedHosts.some(
      (host) => url.hostname === host || url.hostname.endsWith("." + host),
    )
      ? null
      : "web";
  } catch {
    return null;
  }
}
