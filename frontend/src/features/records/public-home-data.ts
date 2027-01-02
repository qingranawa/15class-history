import { useEffect, useReducer, useState } from "react";
import { ApiResponseValidationError } from "@/api/transport";
import { requestAnonymousPublicArchivePayload } from "./public-archive-transport";
import { isLegacyGrade, type RecordType } from "./model";
import type { LegacyGrade } from "../../app/legacy-routing";
import { validatePublicCommemorations, validatePublicGrade, validatePublicList } from "./public-home-contract";

async function read<T>(path: string, decode: (value: unknown) => T | undefined, signal: AbortSignal): Promise<T> {
  const { status, payload } = await requestAnonymousPublicArchivePayload(
    path,
    signal,
  );
  const result = decode(payload);
  if (result === undefined) throw new ApiResponseValidationError(status, [{ code: "invalid_type", path: "" }]);
  return result;
}

export const publicGrade = (signal: AbortSignal) => read("/api/config/public", validatePublicGrade, signal);

export async function publicRecords(
  type: RecordType,
  signal: AbortSignal,
  grade?: LegacyGrade,
) {
  if (grade !== undefined && (type !== "zhengshi" || !isLegacyGrade(grade)))
    throw new TypeError("公开学期筛选无效");
  const path =
    `/api/records?type=${type}&status=approved` +
    (grade === undefined ? "" : `&grade=${encodeURIComponent(grade)}`);
  const records = await read(path, validatePublicList, signal);
  return records.filter(
    (row) =>
      row.type === type &&
      row.status === "approved" &&
      row.access_level === 0 &&
      (grade === undefined || row.grade === grade),
  );
}

export async function publicCommemoration(signal: AbortSignal) {
  const rows = await read("/api/commemorations/today", validatePublicCommemorations, signal);
  return rows.find((row) => row.enabled && row.access_level === 0) ?? null;
}

type Resource<T> = { phase: "loading" | "error" } | { phase: "ready"; data: T };

export function usePublicResource<T>(enabled: boolean, scope: string, load: (signal: AbortSignal) => Promise<T>) {
  const [attempt, retry] = useReducer((count: number) => count + 1, 0);
  const key = scope + ":" + attempt;
  const [current, setCurrent] = useState<{ key: string; result: Resource<T> }>();
  useEffect(() => {
    if (!enabled) {
      setCurrent(undefined);
      return;
    }
    const request = new AbortController();
    void load(request.signal).then(
      (data) => { if (!request.signal.aborted) setCurrent({ key, result: { phase: "ready", data } }); },
      () => { if (!request.signal.aborted) setCurrent({ key, result: { phase: "error" } }); },
    );
    const visible = () => { if (document.visibilityState === "visible") retry(); };
    document.addEventListener("visibilitychange", visible);
    window.addEventListener("online", retry);
    return () => {
      request.abort();
      document.removeEventListener("visibilitychange", visible);
      window.removeEventListener("online", retry);
    };
  }, [enabled, key, load]);
  // Retire data immediately on URL, scope or refresh change, before effects.
  const result: Resource<T> = enabled && current?.key === key ? current.result : { phase: "loading" };
  return { result, retry };
}
