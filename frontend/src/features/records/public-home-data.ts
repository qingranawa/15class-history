import { useEffect, useReducer, useRef, useState } from "react";
import {
  ApiError,
  ApiNetworkError,
  ApiResponseValidationError,
} from "@/api/transport";
import { requestAnonymousPublicArchivePayload } from "./public-archive-transport";
import { isLegacyGrade, type RecordType } from "./model";
import type { LegacyGrade } from "../../app/legacy-routing";
import {
  validatePublicCommemorations,
  validatePublicGrade,
  validatePublicList,
} from "./public-home-contract";

async function read<T>(
  path: string,
  decode: (value: unknown) => T | undefined,
  signal: AbortSignal,
): Promise<T> {
  const { status, payload } = await requestAnonymousPublicArchivePayload(
    path,
    signal,
  );
  const result = decode(payload);
  if (result === undefined)
    throw new ApiResponseValidationError(status, [
      { code: "invalid_type", path: "" },
    ]);
  return result;
}

export const publicGrade = (signal: AbortSignal) =>
  read("/api/config/public", validatePublicGrade, signal);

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
  const rows = await read(
    "/api/commemorations/today",
    validatePublicCommemorations,
    signal,
  );
  return rows.find((row) => row.enabled && row.access_level === 0) ?? null;
}

type Resource<T> =
  | { phase: "loading" | "error" }
  | { phase: "ready"; data: T; refreshError?: boolean };

function temporaryReadFailure(error: unknown) {
  return (
    error instanceof ApiNetworkError ||
    (error instanceof ApiError && error.status >= 500 && error.status < 600)
  );
}

export function usePublicResource<T>(
  enabled: boolean,
  scope: string,
  load: (signal: AbortSignal) => Promise<T>,
) {
  const [attempt, retry] = useReducer((count: number) => count + 1, 0);
  const [current, setCurrent] = useState<{
    scope: string;
    result: Resource<T>;
  }>();
  const lastAutomaticRefresh = useRef<
    { scope: string; at: number } | undefined
  >(undefined);
  useEffect(() => {
    if (!enabled) {
      setCurrent(undefined);
      return;
    }
    // Never retain a result across a change of scope, even if the user
    // switches back before this request has finished.
    setCurrent((previous) =>
      previous?.scope === scope ? previous : undefined,
    );
    const request = new AbortController();
    void load(request.signal).then(
      (data) => {
        if (!request.signal.aborted)
          setCurrent({ scope, result: { phase: "ready", data } });
      },
      (error: unknown) => {
        if (request.signal.aborted) return;
        setCurrent((previous) => ({
          scope,
          result:
            previous?.scope === scope &&
            previous.result.phase === "ready" &&
            temporaryReadFailure(error)
              ? { ...previous.result, refreshError: true }
              : { phase: "error" },
        }));
      },
    );
    const automaticallyRefresh = () => {
      const at = performance.now();
      const previous = lastAutomaticRefresh.current;
      if (previous?.scope === scope && at - previous.at < 250) return;
      lastAutomaticRefresh.current = { scope, at };
      retry();
    };
    const visible = () => {
      if (document.visibilityState === "visible") automaticallyRefresh();
    };
    document.addEventListener("visibilitychange", visible);
    window.addEventListener("online", automaticallyRefresh);
    return () => {
      request.abort();
      document.removeEventListener("visibilitychange", visible);
      window.removeEventListener("online", automaticallyRefresh);
    };
  }, [enabled, scope, attempt, load]);
  // Retire data immediately on a scope change, but keep confirmed public-only
  // data while the same scope is revalidated. Malformed and denied responses
  // discard the old result; successful refreshes replace it completely.
  const result: Resource<T> =
    enabled && current?.scope === scope ? current.result : { phase: "loading" };
  return { result, retry };
}
