import { useQuery } from "@tanstack/react-query";
import { z } from "zod";
import { useSession } from "@/session/session-context";

export const savedPassword = z.object({
  message: z.string(),
  token: z.string().min(1),
});

const submissions = z.array(
  z.object({
    id: z.number().int().positive(),
    submitter_id: z.number().int().positive(),
    title: z.string().min(1),
    content: z.string().nullish(),
    decision: z.string().nullish(),
    created_at: z.string().nullish(),
    decision_at: z.string().nullish(),
  }),
);

export function useMySubmissions(enabled = true) {
  const { snapshot, request } = useSession();
  const identity = snapshot.identity;
  return useQuery({
    queryKey: ["account", "submissions", identity?.id ?? null, snapshot.epoch],
    networkMode: "always",
    gcTime: 0,
    enabled:
      enabled && !!identity && !!request && snapshot.status === "authenticated",
    queryFn: async ({ signal }) => {
      if (!identity || !request) throw new Error("账户当前不可访问");
      const entries = await request("/api/materials?mine=1", submissions, {
        signal,
      });
      return entries.filter((item) => item.submitter_id === identity.id);
    },
  });
}
