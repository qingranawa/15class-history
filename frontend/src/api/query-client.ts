import { QueryClient } from "@tanstack/react-query";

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

// Keep one client for the application lifetime. Query persistence is not enabled;
// identity-aware keys and cache cleanup are added with the session layer.
export const appQueryClient = createAppQueryClient();
