import { QueryClientProvider } from "@tanstack/react-query";
import type { PropsWithChildren } from "react";
import { appQueryClient } from "./query-client";

export function AppQueryProvider({ children }: PropsWithChildren) {
  return <QueryClientProvider client={appQueryClient}>{children}</QueryClientProvider>;
}
