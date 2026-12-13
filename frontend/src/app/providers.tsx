import { QueryClientProvider } from "@tanstack/react-query";
import type { PropsWithChildren } from "react";
import { appQueryClient } from "../api/query-client";
import { ThemeProvider } from "./theme-provider";
import { ToastProvider } from "../components/shared/ToastProvider";
import { SessionProvider } from "../session/session-context";

export function AppProviders({ children }: PropsWithChildren) {
  return (
    <ThemeProvider>
      <QueryClientProvider client={appQueryClient}>
        <SessionProvider>
          <ToastProvider>{children}</ToastProvider>
        </SessionProvider>
      </QueryClientProvider>
    </ThemeProvider>
  );
}
