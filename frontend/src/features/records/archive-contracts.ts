import { z } from "zod";
import { LEGACY_GRADES } from "../../app/legacy-routing.ts";
import { RECORD_TYPES } from "./model.ts";

// The protected route contracts also serve as the startup decoder's reference.
// Defaults, enum changes or shape changes must pass the parity tests.
export const idSchema = z.number().int().positive();
export const metadata = z.object({
  id: idSchema,
  title: z.string().min(1),
  date: z.string().nullish(),
  grade: z.string(),
  type: z.enum(RECORD_TYPES),
  status: z.string(),
  access_level: z.number().int().min(0).max(6),
  related_character_ids: z
    .union([z.string(), z.array(z.number().int())])
    .nullish(),
});
const fields = {
  content: z.string().nullish(),
  honorific: z.string().nullish(),
  notes: z.string().nullish(),
};
export const publicList = z.array(metadata.extend(fields));
export const approvedList = z.array(metadata);

export const publicGradeSchema = z.object({ defaultGrade: z.enum(LEGACY_GRADES) });
export const commemorationList = z.array(
  z.object({
    title: z.string().min(1),
    enabled: z.union([z.boolean(), z.literal(1), z.literal(0)]),
    description: z.string().nullish(),
    yearsSince: z.number().int().nonnegative().nullable(),
    access_level: z.number().int().min(0).max(6),
  }),
);
