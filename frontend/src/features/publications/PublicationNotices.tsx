import { useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link, useSearchParams } from "react-router";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/controls";
import { ErrorState, LoadingState } from "@/components/ui/states";
import { ApiError } from "@/api/client";
import { useSession } from "@/session/session-context";
import {
  displayDate,
  markReadSchema,
  noticesSchema,
  publicPath,
} from "./publication-admin-data";
import "./publication-admin.css";

export function PublicationNotices() {
  const { snapshot, request } = useSession();
  const [params, setParams] = useSearchParams();
  const pageValue = Number(params.get("noticePage") ?? "1");
  const page = Number.isSafeInteger(pageValue) && pageValue > 0 ? pageValue : 1;
  const readValue = params.get("noticeRead");
  const readFilter =
    readValue === "read" || readValue === "unread" ? readValue : "all";
  const kindValue = params.get("noticeKind");
  const kindFilter =
    kindValue === "announcement" || kindValue === "document"
      ? kindValue
      : "all";
  const setFilter = (key: string, value: string) =>
    setParams((previous) => {
      const next = new URLSearchParams(previous);
      if (value === "all" || value === "1") next.delete(key);
      else next.set(key, value);
      return next;
    });
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState("");
  const pending = useRef(false);
  const operations = useRef(new Map<string, string>());
  const endpoint = "/api/publications/notices";
  const query = useQuery({
    queryKey: [
      "account",
      "publication-notices",
      snapshot.identity?.id,
      snapshot.epoch,
      page,
    ],
    enabled: snapshot.status === "authenticated" && !!request,
    queryFn: ({ signal }) => {
      if (!request) throw new Error("会话不可用");
      return request(
        endpoint + "?page=" + page + "&page_size=20",
        noticesSchema,
        { signal },
      );
    },
    networkMode: "always",
    staleTime: 0,
    gcTime: 0,
    retry: false,
    refetchOnWindowFocus: true,
  });
  async function read(id: string) {
    if (!request || pending.current || snapshot.status !== "authenticated")
      return;
    pending.current = true;
    setBusy(id);
    setNotice("");
    const operation = operations.current.get(id) ?? crypto.randomUUID();
    operations.current.set(id, operation);
    try {
      const response = await request(
        endpoint + "/" + encodeURIComponent(id) + "/read",
        markReadSchema,
        {
          method: "PUT",
          headers: { "Idempotency-Key": operation },
          body: "{}",
        },
      );
      if (response.id !== id) throw new Error("通知编号不一致");
      operations.current.delete(id);
      setNotice("已标记为已读。");
      await query.refetch();
    } catch (error) {
      if (error instanceof ApiError && error.status < 500)
        operations.current.delete(id);
      setNotice(
        error instanceof ApiError && [401, 403, 404].includes(error.status)
          ? "当前通知已不可访问，请刷新核对。"
          : "无法确认已读状态，请重新读取通知。",
      );
    } finally {
      pending.current = false;
      setBusy(null);
    }
  }
  if (snapshot.status !== "authenticated" || !snapshot.identity) return null;
  const data = query.isSuccess ? query.data : undefined;
  const filtered = data?.items.filter(
    (item) =>
      (readFilter === "all" || (readFilter === "read") === !!item.read_at) &&
      (kindFilter === "all" || item.kind === kindFilter),
  );
  return (
    <section
      className="account-panel publication-notices"
      aria-labelledby="publication-notices-title"
    >
      <header>
        <div>
          <h2 id="publication-notices-title">公告与文件通知</h2>
          <p className="account-secondary">
            仅显示当前账户有权查阅的有效通知。
          </p>
        </div>
      </header>
      {data && (
        <div className="account-filter">
          <label>
            已读状态
            <Select
              aria-label="通知已读状态"
              value={readFilter}
              onChange={(event) =>
                setFilter("noticeRead", event.currentTarget.value)
              }
            >
              <option value="all">全部</option>
              <option value="unread">未读</option>
              <option value="read">已读</option>
            </Select>
          </label>
          <label>
            通知类别
            <Select
              aria-label="通知类别"
              value={kindFilter}
              onChange={(event) =>
                setFilter("noticeKind", event.currentTarget.value)
              }
            >
              <option value="all">全部</option>
              <option value="announcement">公告</option>
              <option value="document">委员会文件</option>
            </Select>
          </label>
          {data.total > data.page_size && (
            <p className="account-secondary">按当前页筛选。</p>
          )}
        </div>
      )}
      {data ? (
        filtered?.length ? (
          <ul className="publication-notice-list">
            {filtered.map((item) => (
              <li key={item.id}>
                <div>
                  <p className="publication-muted">
                    {item.read_at ? "已读" : "未读"}
                    {item.important ? " · 重要" : ""} ·{" "}
                    {displayDate(item.published_at)}
                  </p>
                  <strong>
                    <Link to={publicPath(item.kind, item.id)}>
                      {item.title}
                    </Link>
                  </strong>
                  {item.summary && <p>{item.summary}</p>}
                </div>
                {!item.read_at && (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={busy !== null}
                    onClick={() => void read(item.id)}
                  >
                    {busy === item.id ? "正在标记…" : "标记已读"}
                  </Button>
                )}
              </li>
            ))}
          </ul>
        ) : (
          <p>
            {data.items.length
              ? "当前页没有符合条件的通知。"
              : "暂无当前可读通知。"}
          </p>
        )
      ) : query.isError ? (
        <ErrorState
          title="通知暂无法读取"
          onRetry={() => void query.refetch()}
        />
      ) : (
        <LoadingState label="正在读取通知" />
      )}
      {data && data.total > data.page_size && (
        <nav className="publication-pagination" aria-label="通知分页">
          <span>第 {data.page} 页</span>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={page <= 1 || query.isFetching}
            onClick={() => setFilter("noticePage", String(page - 1))}
          >
            上一页
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={page * data.page_size >= data.total || query.isFetching}
            onClick={() => setFilter("noticePage", String(page + 1))}
          >
            下一页
          </Button>
        </nav>
      )}
      {notice && <p role="status">{notice}</p>}
    </section>
  );
}
