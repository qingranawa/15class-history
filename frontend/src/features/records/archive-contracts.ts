import { z } from "zod/mini";
import { LEGACY_GRADES } from "../../app/legacy-routing.ts";
import { RECORD_TYPES } from "./model.ts";

// The protected route contracts also serve as the startup decoder's reference.
// Defaults, enum changes or shape changes must pass the parity tests.
export const idSchema = z.int().check(z.positive());
export const metadata = z.object({
  id: idSchema,
  title: z.string().check(z.minLength(1)),
  date: z.nullish(z.string()),
  grade: z.string(),
  type: z.enum(RECORD_TYPES),
  status: z.string(),
  access_level: z.int().check(z.minimum(0), z.maximum(6)),
  related_character_ids: z.nullish(z.union([z.string(), z.array(z.int())])),
});
const fields = {
  content: z.nullish(z.string()),
  honorific: z.nullish(z.string()),
  notes: z.nullish(z.string()),
};
export const publicList = z.array(z.extend(metadata, fields));
export const approvedList = z.array(metadata);

export const publicGradeSchema = z.object({ defaultGrade: z.enum(LEGACY_GRADES) });
export const commemorationList = z.array(
  z.object({
    title: z.string().check(z.minLength(1)),
    enabled: z.union([z.boolean(), z.literal(1), z.literal(0)]),
    description: z.nullish(z.string()),
    yearsSince: z.nullable(z.int().check(z.nonnegative())),
    access_level: z.int().check(z.minimum(0), z.maximum(6)),
  }),
);
