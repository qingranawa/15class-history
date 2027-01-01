import { z } from "zod/mini";
import { handlerSchema } from "./rights-admin-data";
const id = z.int().check(z.positive());
const revision = z.int().check(z.nonnegative());
export const configSchema = z.object({
  requested_open: z.boolean(),
  notice_version: z.string(),
  privacy_notice: z.string(),
  retention_days: z.int().check(z.nonnegative()),
  allowed_handler_ids: z.array(id),
  approved_policy_reference: z.string(),
  anonymous_submission_enabled: z.boolean(),
  anonymous_submission_effective: z.optional(z.boolean()),
  anonymous_amendment_effective: z.optional(z.boolean()),
  revision,
  open: z.boolean(),
  policy_approved: z.boolean(),
  contact_approved: z.boolean(),
  guardian_enabled: z.boolean(),
  lookup_enabled: z.boolean(),
  lifecycle_enabled: z.boolean(),
  conflict_screener_ids: z.array(id),
  guardian_consent_enabled: z.boolean(),
  guardian_verifier_ids: z.array(id),
  confirmed_contact: z.nullable(z.string()),
  eligible_handlers: z.array(handlerSchema),
});
export type RightsConfig = z.infer<typeof configSchema>;
