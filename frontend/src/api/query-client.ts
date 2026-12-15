import { QueryClient } from "@tanstack/react-query";
import { registerAppQueryReset } from "./query-reset.ts";

export function createAppQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: {
        retry: false,
        staleTime: 0,
        refetchOnWindowFocus: true,
      },
      mutations: {
        retry: false,
      },
    },
  });
}

export function clearSessionQueries(client: QueryClient): void {
  void client.cancelQueries().catch(() => undefined);
  client.clear();
}

// Keep one non-persisted client for the application lifetime.
export const appQueryClient = createAppQueryClient();

registerAppQueryReset(() => clearSessionQueries(appQueryClient));
