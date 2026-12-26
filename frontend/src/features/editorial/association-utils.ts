export function ids(input: unknown): number[] {
  let value = input;
  if (typeof input === "string") {
    try {
      value = JSON.parse(input) as unknown;
    } catch {
      return [];
    }
  }
  if (!Array.isArray(value)) return [];
  return [
    ...new Set(
      value.filter(
        (entry): entry is number =>
          typeof entry === "number" && Number.isSafeInteger(entry) && entry > 0,
      ),
    ),
  ];
}

export function formIds(form: FormData, name: string) {
  return String(form.get(name) ?? "")
    .split(",")
    .map(Number)
    .filter((id) => Number.isSafeInteger(id) && id > 0);
}
