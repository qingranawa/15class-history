import { useQuery } from "@tanstack/react-query";
import { createApiClient } from "@/api/client";
import { belongsToList, publicList, recordListPath } from "./data";
import { peopleSchema } from "./archive-people-data";
import { RECORD_TYPES } from "./model";

export async function readPublicInsights(signal: AbortSignal) {
  // Insights and exports are intentionally anonymous even in a privileged
  // session. They must never count restricted records or inherit cookies.
  const publicClient = createApiClient({
    fetcher: (input, init) => globalThis.fetch(input, { ...init, credentials: "omit" }),
  });
  const [records, people] = await Promise.all([
    Promise.all(RECORD_TYPES.map(async (type) => {
      const rows = await publicClient.request(recordListPath(type), publicList, { signal });
      return rows.filter((row) => belongsToList(row, type) && row.access_level === 0);
    })),
    publicClient.request("/api/characters", peopleSchema, { signal }),
  ]);
  return { records: records.flat(), people };
}

export function usePublicArchiveData(surface: "stats" | "graph", enabled = true) {
  return useQuery({
    queryKey: ["archive-public-insights", surface],
    enabled,
    networkMode: "always",
    gcTime: 0,
    queryFn: ({ signal }) => readPublicInsights(signal),
  });
}
