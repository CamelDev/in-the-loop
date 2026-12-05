import { QueryClient } from "@tanstack/react-query";

/** Creates a TanStack Query client configured for local Electron IPC queries. */
export function createAppQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: {
        retry: false,
        refetchOnWindowFocus: false,
        staleTime: 30_000,
      },
    },
  });
}

export const queryClient = createAppQueryClient();
