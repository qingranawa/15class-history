import { useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient, type QueryKey } from "@tanstack/react-query";
import { z } from "zod/mini";
import { ShieldCheck, Shield } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { ApiClient } from "@/api/client";
import { json } from "./auth-ui-contract";
import "./recent-verification.css";

const recentVerificationSchema = z.object({
  status: z.enum([
    "inactive",
    "active",
    "expired",
    "terminated",
    "invalidated",
  ]),
  serverNow: z.int(),
  verifiedAt: z.nullable(z.int()),
  expiresAt: z.nullable(z.int()),
  assurance: z.nullable(z.string()),
  reusableScopeIds: z.array(z.string()),
});
const recentVerificationResponseSchema = z.object({
  available: z.boolean(),
  recentVerification: z.nullable(recentVerificationSchema),
});
type RecentVerification = z.infer<typeof recentVerificationSchema>;
const endSchema = z.object({
  ok: z.literal(true),
  recentVerification: z.nullable(recentVerificationSchema),
});
function countdown(state: RecentVerification | null, receivedAt: number) {
  if (
    state?.status !== "active" ||
    state.verifiedAt === null ||
    state.expiresAt === null ||
    state.expiresAt - state.verifiedAt !== 900 ||
    !state.reusableScopeIds.includes("account_metadata") ||
    state.serverNow < state.verifiedAt
  )
    return 0;
  return Math.max(
    0,
    Math.floor(
      state.expiresAt -
        state.serverNow -
        Math.max(0, performance.now() - receivedAt) / 1000,
    ),
  );
}
export default function RecentVerificationStatus({
  read,
  queryKey,
  disabled,
  onConfirm,
}: {
  read: ApiClient["request"];
  queryKey: QueryKey;
  disabled: boolean;
  onConfirm: () => void;
}) {
  const client = useQueryClient();
  const query = useQuery({
    queryKey,
    queryFn: async ({ signal }) => ({
      data: await read(
        "/api/auth/recent-verification",
        recentVerificationResponseSchema,
        { signal },
      ),
      receivedAt: performance.now(),
    }),
    retry: false,
    staleTime: 0,
    gcTime: 0,
    refetchOnWindowFocus: true,
    refetchOnReconnect: true,
  });
  const [ending, setEnding] = useState(false),
    [endError, setEndError] = useState(false),
    [tick, setTick] = useState(0);
  const controller = useRef<AbortController | null>(null);
  useEffect(() => () => controller.current?.abort(), []);
  const state = query.data?.data.recentVerification ?? null;
  const remaining = countdown(state, query.data?.receivedAt ?? 0);
  const active = remaining > 0 && !query.isError && !endError;
  // This local clock is display-only. Every operation still goes to the server.
  useEffect(() => {
    if (!active) return;
    const timer = window.setInterval(() => setTick((value) => value + 1), 1000);
    return () => window.clearInterval(timer);
  }, [active]);
  void tick;
  async function end() {
    if (controller.current || disabled) return;
    const operation = new AbortController();
    controller.current = operation;
    setEnding(true);
    setEndError(false);
    try {
      const response = await read(
        "/api/auth/recent-verification/end",
        endSchema,
        json({}, operation.signal),
      );
      if (operation.signal.aborted) return;
      if (!response.recentVerification) throw new Error("unconfirmed");
      await client.cancelQueries({ queryKey, exact: true });
      if (operation.signal.aborted) return;
      client.setQueryData(queryKey, {
        data: {
          available: true,
          recentVerification: response.recentVerification,
        },
        receivedAt: performance.now(),
      });
      if (response.recentVerification.status !== "terminated")
        setEndError(true);
    } catch {
      if (!operation.signal.aborted) setEndError(true);
    } finally {
      if (controller.current === operation) {
        controller.current = null;
        if (!operation.signal.aborted) setEnding(false);
      }
    }
  }
  if (query.data?.data.available === false && !query.isError) return null;
  const unknown = query.isError || endError || (!query.isPending && !state);
  const expired =
    state?.status === "expired" ||
    (state?.status === "active" && remaining === 0);
  const status = ending
    ? "正在结束…"
    : unknown
      ? "状态待确认"
      : query.isPending
        ? "正在读取…"
        : active
          ? "已验证"
          : expired
            ? "已过期"
            : state?.status === "terminated"
              ? "已结束"
              : state?.status === "invalidated"
                ? "需重新验证"
                : "未验证";
  const display = `${Math.floor(remaining / 60)
    .toString()
    .padStart(2, "0")}:${(remaining % 60).toString().padStart(2, "0")}`;
  const Icon = active ? ShieldCheck : Shield;
  return (
    <section aria-label="近期身份验证" className="recent-verification">
      <Icon
        className="recent-verification-icon"
        size={23}
        strokeWidth={1.65}
        aria-hidden="true"
      />
      <div className="recent-verification-copy">
        <h2>近期身份验证</h2>
        <p>仅适用于通行密钥名称修改，重要安全操作仍需单独确认。</p>
      </div>
      <div className="recent-verification-actions">
        <div className="recent-verification-state">
          <span
            role="status"
            className={active ? "recent-verification-verified" : undefined}
          >
            {status}
          </span>
          {active && (
            <time
              aria-label="剩余有效时间"
              className="recent-verification-time"
            >
              {display}
            </time>
          )}
        </div>
        {unknown ? (
          <Button
            type="button"
            variant="outline"
            disabled={disabled || ending || query.isFetching}
            onClick={() => {
              void query.refetch().then((result) => {
                if (result.isSuccess) setEndError(false);
              });
            }}
          >
            重新读取
          </Button>
        ) : active || ending ? (
          <Button
            type="button"
            variant="outline"
            disabled={disabled || ending}
            onClick={() => void end()}
          >
            结束验证
          </Button>
        ) : (
          <Button
            type="button"
            variant="outline"
            disabled={disabled || ending || query.isPending}
            onClick={onConfirm}
          >
            {expired ||
            state?.status === "terminated" ||
            state?.status === "invalidated"
              ? "重新验证"
              : "确认身份"}
          </Button>
        )}
      </div>
      {endError ? (
        <p className="recent-verification-note" role="alert">
          未能确认已结束，请重新读取状态后重试。
        </p>
      ) : query.isError ? (
        <p className="recent-verification-note" role="alert">
          验证状态暂不可读取，请重试。
        </p>
      ) : active ? (
        <p className="recent-verification-note">
          当前会话固定15分钟有效，不会因继续操作而延长。
        </p>
      ) : null}
    </section>
  );
}
