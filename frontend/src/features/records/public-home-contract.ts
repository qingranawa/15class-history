import type { ArchiveRecord } from "./data";
import { isLegacyGrade, RECORD_TYPES, type RecordType } from "./model.ts";

type JsonObject = Record<string, unknown>;
type Decode<T> = (value: unknown) => T | undefined;

function object(value: unknown): value is JsonObject {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
function nonempty(value: unknown): value is string {
  return typeof value === "string" && value.length > 0;
}
function integer(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value);
}
function level(value: unknown): value is number {
  return integer(value) && value >= 0 && value <= 6;
}
function text(value: unknown): value is string | null | undefined {
  return value == null || typeof value === "string";
}
function related(
  value: unknown,
): value is string | number[] | null | undefined {
  return text(value) || (Array.isArray(value) && value.every(integer));
}
function archiveType(value: unknown): value is RecordType {
  return (
    typeof value === "string" && RECORD_TYPES.some((type) => type === value)
  );
}
function flag(value: unknown): value is boolean | 0 | 1 {
  return typeof value === "boolean" || value === 0 || value === 1;
}
function array<T>(read: Decode<T>): Decode<T[]> {
  return (value) => {
    if (!Array.isArray(value)) return undefined;
    const output: T[] = [];
    for (const item of value) {
      const decoded = read(item);
      if (decoded === undefined) return undefined;
      output.push(decoded);
    }
    return output;
  };
}

function publicRecord(input: unknown): ArchiveRecord | undefined {
  if (!object(input)) return undefined;
  const {
    id,
    type,
    title,
    grade,
    status,
    access_level,
    date,
    content,
    honorific,
    notes,
    related_character_ids,
  } = input;
  if (
    !integer(id) ||
    id <= 0 ||
    !archiveType(type) ||
    !nonempty(title) ||
    typeof grade !== "string" ||
    typeof status !== "string" ||
    !level(access_level) ||
    !text(date) ||
    !text(content) ||
    !text(honorific) ||
    !text(notes) ||
    !related(related_character_ids)
  ) {
    return undefined;
  }
  return {
    id,
    type,
    title,
    grade,
    status,
    access_level,
    ...("date" in input ? { date } : {}),
    ...("content" in input ? { content } : {}),
    ...("honorific" in input ? { honorific } : {}),
    ...("notes" in input ? { notes } : {}),
    ...("related_character_ids" in input
      ? {
          related_character_ids: Array.isArray(related_character_ids)
            ? [...related_character_ids]
            : related_character_ids,
        }
      : {}),
  };
}

export type PublicCommemoration = {
  title: string;
  enabled: boolean | 0 | 1;
  description?: string | null | undefined;
  yearsSince: number | null;
  access_level: number;
};
function commemoration(input: unknown): PublicCommemoration | undefined {
  if (!object(input)) return undefined;
  const { title, enabled, description, yearsSince, access_level } = input;
  if (
    !nonempty(title) ||
    !flag(enabled) ||
    !text(description) ||
    (yearsSince !== null && (!integer(yearsSince) || yearsSince < 0)) ||
    !level(access_level)
  ) {
    return undefined;
  }
  return {
    title,
    enabled,
    yearsSince,
    access_level,
    ...("description" in input ? { description } : {}),
  };
}

// These startup-only contracts accept JSON; protect equivalence to the
// original Zod shapes in public-home-contract.test.mjs.
export const validatePublicList = array(publicRecord);
export const validatePublicCommemorations = array(commemoration);
export function validatePublicGrade(value: unknown) {
  return object(value) && isLegacyGrade(value.defaultGrade)
    ? { defaultGrade: value.defaultGrade }
    : undefined;
}
