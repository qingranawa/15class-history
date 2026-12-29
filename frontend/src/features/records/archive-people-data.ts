import { useQuery } from "@tanstack/react-query";
import { z } from "zod/mini";
import { idSchema, useReadSession, type ReadSession } from "./data";

export const peopleSchema = z.array(
  z.object({
    id: idSchema,
    name: z.string().check(z.minLength(1)),
    gender: z.nullish(z.string()),
    firstAge: z.nullish(z.union([z.string(), z.number()])),
    first_age: z.nullish(z.union([z.string(), z.number()])),
    traits: z.nullish(z.string()),
    description: z.nullish(z.string()),
    desc: z.nullish(z.string()),
    nicknames: z.optional(z.array(z.string())),
  }),
);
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
