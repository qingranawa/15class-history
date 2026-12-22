import type { LegacySearch } from "./legacy-routing.ts";

function parsePrimitive(value: string): string | number | boolean {
  if (value === "true") return true;
  if (value === "false") return false;
  const number = Number(value);
  return Number.isFinite(number) && String(number) === value ? number : value;
}

// Existing bookmarks support typed JSON values and repeated URL keys.
// Parse only singleton strings as JSON; raw admission checks use URLSearchParams directly.
export function parseRouteSearch(urlSearch: string): LegacySearch {
  const result = Object.create(null) as LegacySearch;
  const grouped = new Map<string, Array<string | number | boolean>>();
  for (const [key, value] of new URLSearchParams(urlSearch)) {
    const values = grouped.get(key);
    if (values) values.push(parsePrimitive(value));
    else grouped.set(key, [parsePrimitive(value)]);
  }
  for (const [key, values] of grouped) {
    const first = values[0];
    if (values.length === 1 && typeof first === "string") {
      try {
        result[key] = JSON.parse(first);
      } catch {
        result[key] = first;
      }
    } else {
      result[key] = values.length === 1 ? first : values;
    }
  }
  return result;
}

function formatRouteValue(value: unknown): string {
  if (typeof value === "string") {
    try {
      JSON.parse(value);
      return JSON.stringify(value);
    } catch {
      return value;
    }
  }
  if (value !== null && typeof value === "object") {
    try {
      return JSON.stringify(value);
    } catch {
      // Treat malformed/non-serializable data as text, not executable code.
    }
  }
  return String(value);
}

export function createRouteSearch(search: LegacySearch): string {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(search)) {
    if (value !== undefined) query.set(key, formatRouteValue(value));
  }
  const encoded = query.toString();
  return encoded ? "?" + encoded : "";
}
