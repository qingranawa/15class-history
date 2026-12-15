import { useQuery } from "@tanstack/react-query";
import { z } from "zod";
import { idSchema, useReadSession, type ReadSession } from "./data";

export const peopleSchema = z.array(z.object({
  id: idSchema,
  name: z.string().min(1),
  gender: z.string().nullish(),
  firstAge: z.union([z.string(), z.number()]).nullish(),
  first_age: z.union([z.string(), z.number()]).nullish(),
  traits: z.string().nullish(),
  description: z.string().nullish(),
  desc: z.string().nullish(),
  nicknames: z.array(z.string()).optional(),
}));
export type ArchivePerson = z.infer<typeof peopleSchema>[number];

export function readPeople(session: ReadSession, signal: AbortSignal) {
  return session.scopedRequest("/api/characters", peopleSchema, { signal });
}

export function useArchivePeople(enabled: boolean, refreshOnMount = false) {
  const session = useReadSession();
  return useQuery({
    queryKey: [...session.key, refreshOnMount ? "search-people" : "people"],
    enabled: enabled && session.ready,
    refetchOnMount: refreshOnMount ? "always" : false,
    gcTime: 0,
    networkMode: "always",
    queryFn: ({ signal }) => readPeople(session, signal),
  });
}
