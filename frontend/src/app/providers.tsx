import type { PropsWithChildren } from "react";
import { ThemeProvider } from "./theme-provider";
import { SessionProvider } from "../session/session-context";

export function AppProviders({ children }: PropsWithChildren) {
  return (
    <ThemeProvider>
      <SessionProvider>{children}</SessionProvider>
    </ThemeProvider>
  );
}
