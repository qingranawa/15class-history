import { accessSync, constants } from "node:fs";

// The reviewed WebKit date input placeholder was rendered on 2026-12-26.
// Playwright's fixed JS Date does not control the empty native date control.
// Keep only the Linux hosted visual browser subprocess on that date.
export function nativeClockBrowserEnv(
  engine,
  env = process.env,
  platform = process.platform,
  arch = process.arch,
  requireReadable = (file) => accessSync(file, constants.R_OK),
) {
  if (
    engine !== "webkit" ||
    platform !== "linux" ||
    arch !== "x64" ||
    env.VISUAL_RENDER_PROFILE !== "ubuntu-hosted-runner"
  ) {
    return undefined;
  }
  const library = "/usr/lib/x86_64-linux-gnu/faketime/libfaketimeMT.so.1";
  requireReadable(library);
  return {
    ...env,
    LD_PRELOAD: library,
    FAKETIME: "@2026-12-26 12:00:00",
    FAKETIME_DONT_FAKE_MONOTONIC: "1",
    NO_FAKE_STAT: "1",
    TZ: "UTC",
  };
}
