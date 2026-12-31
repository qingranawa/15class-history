import { useEffect, useRef, useState } from "react";
import { Link, useLocation, useSearchParams } from "react-router";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/controls";
import { EmptyState, ErrorState, LoadingState } from "@/components/ui/states";
import { Dialog } from "@/components/ui/dialog";
import { Breadcrumb } from "@/components/shared/Breadcrumb";
import { useSession } from "@/session/session-context";
import { PublicationBody } from "./PublicationBody";
import {
  accessNames,
  apiRoute,
  authorizedAttachment,
  categoriesSchema,
  detailRoute,
  displayDate,
  effectNames,
  effects,
  importantSchema,
  pageSchema,
  publicationDetail,
  usePublicationResource,
  validId,
  versionsSchema,
  type PublicationAttachment,
  type PublicationDetail,
  type PublicationKind,
  type PublicationRelation,
  type PublicationSummary,
  type PublicationVersion,
} from "./publication-data";
import "@/features/information/editorial-hero.css";
import "./publications.css";

const label = (kind: PublicationKind) =>
  kind === "document" ? "文件" : "公告";
function PublicationStatus({ item }: { item: PublicationSummary }) {
  return (
    <span className="publication-state">
      {item.status === "archived" ? "已归档 · " : ""}
      {effectNames[item.effect_status]}
    </span>
  );
}
export function PublicationRows({ items }: { items: PublicationSummary[] }) {
  return (
    <ul className="publication-rows">
      {items.map((item) => (
        <li key={item.id}>
          <div className="publication-row-meta">
            <time>{displayDate(item.published_at)}</time>
            <span>{item.category_name ?? label(item.kind)}</span>
            {item.pinned && <strong>置顶</strong>}
            {item.important && <strong>重要</strong>}
          </div>
          <div className="publication-row-copy">
            <h3>
              <Link to={detailRoute(item.kind, item.id)}>{item.title}</Link>
            </h3>
            {item.number && <p className="publication-number">{item.number}</p>}
            {item.summary && <p>{item.summary}</p>}
            <p className="publication-row-issuer">
              {item.issuer} · <PublicationStatus item={item} />
            </p>
          </div>
          <Button asChild variant="unstyled" className="publication-row-entry">
            <Link
              to={detailRoute(item.kind, item.id)}
              aria-label={`阅读${item.title}`}
            >
              阅读全文 →
            </Link>
          </Button>
        </li>
      ))}
    </ul>
  );
}
function PublicationList({ kind }: { kind: PublicationKind }) {
  const [params, setParams] = useSearchParams();
  const q = params.get("q") ?? "",
    category = params.get("category_id") ?? "",
    effect = params.get("effect_status") ?? "";
  const page = Math.max(
    1,
    Math.min(100000, Number.parseInt(params.get("page") ?? "1", 10) || 1),
  );
  const [input, setInput] = useState(q);
  useEffect(() => setInput(q), [q]);
  const query = new URLSearchParams({ page: String(page), page_size: "20" });
  if (q) query.set("q", q);
  if (category) query.set("category_id", category);
  if (effects.safeParse(effect).success) query.set("effect_status", effect);
  const list = usePublicationResource(`${apiRoute(kind)}?${query}`, pageSchema);
  const categories = usePublicationResource(
    `/api/publications/categories?kind=${kind}`,
    categoriesSchema,
  );
  const important = usePublicationResource(
    "/api/announcements/important?limit=5",
    importantSchema,
    kind === "announcement" && !q && !category && !effect && page === 1,
  );
  const update = (changes: Record<string, string>) => {
    const next = new URLSearchParams(params);
    for (const [key, value] of Object.entries(changes))
      if (value) next.set(key, value);
      else next.delete(key);
    if (!("page" in changes)) next.delete("page");
    setParams(next);
  };
  const result = list.result;
  return (
    <>
      <header className="publication-heading">
        <Breadcrumb
          parents={
            kind === "document"
              ? [{ label: "公告与文件", to: "/announcements" }]
              : []
          }
          current={kind === "document" ? "委员会文件" : "公告与文件"}
        />
        <p className="publication-kicker">ANNOUNCEMENTS &amp; DOCUMENTS</p>
        <h1>
          公告与文件<span>。</span>
        </h1>
        <p>编纂委员会的正式公告、制度文件及公开发布记录。</p>
      </header>
      <nav className="publication-tabs" aria-label="公告与文件分类">
        <Link
          to="/announcements"
          aria-current={kind === "announcement" ? "page" : undefined}
        >
          公告
        </Link>
        <Link
          to="/announcements/documents"
          aria-current={kind === "document" ? "page" : undefined}
        >
          委员会文件
        </Link>
      </nav>
      {kind === "announcement" &&
        important.result.phase === "ready" &&
        important.result.data.items.length > 0 && (
          <section className="publication-important">
            <p className="publication-kicker">IMPORTANT NOTICES</p>
            <h2>重要公告</h2>
            <PublicationRows items={important.result.data.items} />
          </section>
        )}
      <section aria-labelledby="publication-list-heading">
        <div className="publication-section-heading">
          <h2 id="publication-list-heading">
            {kind === "announcement" ? "最新公告" : "文件目录"}
          </h2>
          {result.phase === "ready" && <p>{result.data.total} 项</p>}
        </div>
        <form
          className="publication-filters"
          onSubmit={(event) => {
            event.preventDefault();
            update({ q: input.trim().slice(0, 150) });
          }}
        >
          <div>
            <label htmlFor="publication-q">检索{label(kind)}</label>
            <Input
              id="publication-q"
              type="search"
              value={input}
              maxLength={150}
              onChange={(event) => setInput(event.currentTarget.value)}
              placeholder="标题、文号、关键字"
            />
          </div>
          <div>
            <label htmlFor="publication-category">类别</label>
            <Select
              id="publication-category"
              aria-label="类别"
              value={category}
              onChange={(event) =>
                update({ category_id: event.currentTarget.value })
              }
            >
              <option value="">全部类别</option>
              {categories.result.phase === "ready" &&
                categories.result.data.items
                  .filter((x) => x.active)
                  .map((x) => (
                    <option key={x.id} value={x.id}>
                      {x.name}
                    </option>
                  ))}
            </Select>
            {categories.result.phase === "error" && (
              <span className="publication-small">类别暂不可用</span>
            )}
          </div>
          <div>
            <label htmlFor="publication-effect">效力状态</label>
            <Select
              id="publication-effect"
              aria-label="效力状态"
              value={effect}
              onChange={(event) =>
                update({ effect_status: event.currentTarget.value })
              }
            >
              <option value="">全部状态</option>
              {Object.entries(effectNames).map(([id, name]) => (
                <option key={id} value={id}>
                  {name}
                </option>
              ))}
            </Select>
          </div>
          <Button type="submit">搜索</Button>
          {(q || category || effect) && (
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                setInput("");
                setParams({});
              }}
            >
              清除
            </Button>
          )}
        </form>
        {result.phase === "loading" ? (
          <LoadingState label={`正在加载${label(kind)}`} />
        ) : result.phase === "error" ? (
          <ErrorState
            title={`暂时无法获取${label(kind)}`}
            description="请检查连接后重试。"
            onRetry={list.retry}
          />
        ) : result.phase === "ready" && result.data.items.length ? (
          <>
            <PublicationRows items={result.data.items} />
            <nav className="publication-pagination" aria-label="列表分页">
              <Button
                variant="outline"
                type="button"
                disabled={page <= 1}
                onClick={() => update({ page: String(page - 1) })}
              >
                上一页
              </Button>
              <span>
                第 {result.data.page} /{" "}
                {Math.max(
                  1,
                  Math.ceil(result.data.total / result.data.page_size),
                )}{" "}
                页
              </span>
              <Button
                variant="outline"
                type="button"
                disabled={
                  page >= Math.ceil(result.data.total / result.data.page_size)
                }
                onClick={() => update({ page: String(page + 1) })}
              >
                下一页
              </Button>
            </nav>
          </>
        ) : (
          <EmptyState
            title="暂无符合条件的发布记录"
            description="没有找到当前可查看的公告或文件。"
          />
        )}
      </section>
    </>
  );
}
const relationNames = {
  references: "引用",
  amends: "修订",
  repeals: "废止",
  corrects: "更正",
  implements: "实施",
  related: "关联",
} as const;
function relationLink(relation: PublicationRelation) {
  if (relation.kind === "clause") return "/principle";
  if (relation.kind === "record" && /^\d+$/u.test(relation.target_id))
    return `/records/${relation.target_id}`;
  if (
    (relation.kind === "announcement" || relation.kind === "document") &&
    validId(relation.kind, relation.target_id)
  )
    return detailRoute(relation.kind, relation.target_id);
  return null;
}
function AttachmentList({ item }: { item: PublicationDetail }) {
  const { snapshot, request } = useSession();
  const [preview, setPreview] = useState<{ url: string; title: string } | null>(
    null,
  );
  const [pending, setPending] = useState<string | null>(null);
  const [error, setError] = useState("");
  const active = useRef<AbortController | null>(null);
  const object = useRef<string | null>(null);
  function clear() {
    if (object.current) {
      URL.revokeObjectURL(object.current);
      object.current = null;
    }
    setPreview(null);
  }
  useEffect(
    () => () => {
      active.current?.abort();
      if (object.current) URL.revokeObjectURL(object.current);
    },
    [],
  );
  async function open(attachment: PublicationAttachment, show: boolean) {
    if (active.current) return;
    const controller = new AbortController();
    active.current = controller;
    setPending(attachment.id);
    setError("");
    clear();
    try {
      const { blob, mime } = await authorizedAttachment(
        item.kind,
        item.id,
        attachment,
        controller.signal,
        snapshot.status === "authenticated" ? request : undefined,
      );
      if (controller.signal.aborted) return;
      if (
        show &&
        (mime !== "application/pdf" || attachment.mime !== "application/pdf")
      )
        throw new Error("附件不是PDF");
      const url = URL.createObjectURL(
        show
          ? new Blob([blob], { type: "application/pdf" })
          : new Blob([blob], { type: "application/octet-stream" }),
      );
      object.current = url;
      if (show) setPreview({ url, title: attachment.filename });
      else {
        const a = document.createElement("a");
        a.href = url;
        a.download = attachment.filename.replace(/[\\/\u0000-\u001f]/gu, "_");
        a.click();
        window.setTimeout(() => {
          if (object.current === url) {
            URL.revokeObjectURL(url);
            object.current = null;
          }
        }, 1000);
      }
    } catch {
      if (!controller.signal.aborted)
        setError("无法读取该附件，请确认访问权限并重试。");
    } finally {
      if (active.current === controller) {
        active.current = null;
        setPending(null);
      }
    }
  }
  if (!item.attachments.length) return null;
  return (
    <section className="publication-detail-section">
      <h2>附件</h2>
      <ul className="publication-attachments">
        {item.attachments.map((attachment) => (
          <li key={attachment.id}>
            <span>
              {attachment.filename}
              <small>{Math.ceil(attachment.size / 1024)} KB</small>
            </span>
            <div>
              {attachment.mime === "application/pdf" && (
                <Button
                  variant="outline"
                  size="sm"
                  disabled={!!pending}
                  onClick={() => void open(attachment, true)}
                >
                  预览 PDF
                </Button>
              )}
              <Button
                variant="outline"
                size="sm"
                disabled={!!pending}
                onClick={() => void open(attachment, false)}
              >
                {pending === attachment.id ? "读取中…" : "下载"}
              </Button>
            </div>
          </li>
        ))}
      </ul>
      {error && <p role="alert">{error}</p>}
      {preview && (
        <Dialog
          title={`附件预览：${preview.title}`}
          open
          onOpenChange={(value) => {
            if (!value) clear();
          }}
        >
          <object
            data={preview.url}
            type="application/pdf"
            className="publication-pdf"
            aria-label="PDF附件预览"
          >
            <p>浏览器无法内嵌预览，请使用下载功能。</p>
          </object>
        </Dialog>
      )}
    </section>
  );
}
function PublicationArticle({
  item,
  history,
}: {
  item: PublicationDetail;
  history?: boolean;
}) {
  const [feedback, setFeedback] = useState("");
  return (
    <article className="publication-paper" aria-label={item.title}>
      <header className="publication-paper-heading">
        <p>{item.issuer}</p>
        <div className="publication-publication-label">{label(item.kind)}</div>
        <h1>{item.title}</h1>
        {item.number && (
          <p className="publication-paper-number">{item.number}</p>
        )}
        <div className="publication-paper-meta">
          <span>公布：{displayDate(item.published_at)}</span>
          <span>成文：{displayDate(item.issue_date)}</span>
          <PublicationStatus item={item} />
          <span>{accessNames[item.visibility]}</span>
        </div>
      </header>
      {history && (
        <p className="publication-history-note" role="status">
          历史发布版本，当前效力以最新正式公布文件为准。
        </p>
      )}
      {(item.effective_from || item.expires_at) && (
        <p className="publication-effective">
          生效：{displayDate(item.effective_from)}　失效：
          {displayDate(item.expires_at)}
        </p>
      )}
      {item.summary && <p className="publication-summary">{item.summary}</p>}
      <PublicationBody value={item.body} />
      <footer className="publication-signature">
        <p>{item.signatory || item.issuer}</p>
        <time>{displayDate(item.issue_date)}</time>
      </footer>
      <div className="publication-action-row">
        <Button variant="outline" type="button" onClick={() => window.print()}>
          打印
        </Button>
        <Button
          variant="outline"
          type="button"
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(
                [
                  item.title,
                  item.number,
                  item.issuer,
                  item.body,
                  item.signatory,
                  displayDate(item.issue_date),
                ]
                  .filter(Boolean)
                  .join("\n"),
              );
              setFeedback("已复制正文。");
            } catch {
              setFeedback("无法自动复制，可手动选取正文。");
            }
          }}
        >
          复制正文
        </Button>
        <span role="status">{feedback}</span>
      </div>
    </article>
  );
}
function PublicationDetails({
  kind,
  id,
}: {
  kind: PublicationKind;
  id: string;
}) {
  const detail = usePublicationResource(
    `${apiRoute(kind)}/${encodeURIComponent(id)}`,
    publicationDetail,
  );
  const [selected, setSelected] = useState<PublicationVersion | null>(null);
  const versions = usePublicationResource(
    `${apiRoute(kind)}/${encodeURIComponent(id)}/versions`,
    versionsSchema,
    detail.result.phase === "ready",
  );
  const { snapshot } = useSession();
  useEffect(() => setSelected(null), [snapshot.epoch, id]);
  const item = detail.result.phase === "ready" ? detail.result.data : null;
  const picked =
    selected &&
    versions.result.phase === "ready" &&
    versions.result.data.items.some((v) => v.version_id === selected.version_id)
      ? selected
      : null;
  useEffect(() => {
    if (item) document.title = `${item.title} · 15班史记`;
  }, [item]);
  return (
    <>
      <Breadcrumb
        className="publication-detail-breadcrumb"
        parents={[
          { label: "公告与文件", to: "/announcements" },
          ...(kind === "document"
            ? [{ label: "委员会文件", to: "/announcements/documents" }]
            : []),
        ]}
        current={item?.title ?? (kind === "document" ? "文件详情" : "公告详情")}
      />
      {detail.result.phase === "loading" ? (
        <LoadingState label={`正在读取${label(kind)}`} />
      ) : !item ? (
        <ErrorState
          title={`${label(kind)}暂不可读取`}
          description="内容可能尚未公开、已撤回或需要相应访问权限。"
          onRetry={detail.retry}
        />
      ) : (
        <>
          <PublicationArticle
            item={picked?.snapshot ?? item}
            history={!!picked}
          />
          {!picked && (
            <>
              <AttachmentList
                key={`${snapshot.epoch}:${item.id}:${item.revision}`}
                item={item}
              />
              {item.relations.length > 0 && (
                <section className="publication-detail-section">
                  <h2>关联文件与史事</h2>
                  <ul className="publication-relations">
                    {item.relations.map((r, i) => {
                      const url = relationLink(r);
                      return (
                        <li key={i}>
                          <span className="publication-relation-type">
                            {relationNames[r.relation_type ?? "references"]}{" "}
                            ·{" "}
                          </span>
                          {url ? (
                            <Link to={url}>{r.label || r.target_id}</Link>
                          ) : (
                            <span>{r.label || r.target_id}</span>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                </section>
              )}
            </>
          )}
          <section className="publication-detail-section">
            <h2>发布与修订记录</h2>
            {picked && (
              <Button variant="outline" onClick={() => setSelected(null)}>
                返回当前发布版本
              </Button>
            )}
            {versions.result.phase === "loading" ? (
              <LoadingState label="正在读取版本记录" />
            ) : versions.result.phase === "error" ? (
              <ErrorState title="版本记录暂不可读取" onRetry={versions.retry} />
            ) : versions.result.phase === "ready" &&
              versions.result.data.items.length > 0 ? (
              <ul className="publication-versions">
                {versions.result.data.items.map((version) => (
                  <li key={version.version_id}>
                    <span>
                      版本 {version.revision} ·{" "}
                      {version.action === "publish"
                        ? "首次公布"
                        : version.action === "revision"
                          ? "修订发布"
                          : "发布历史"}{" "}
                      ·{" "}
                      {displayDate(
                        version.snapshot.published_at ?? version.created_at,
                      )}
                    </span>
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={picked?.version_id === version.version_id}
                      onClick={() => {
                        setSelected(version);
                        window.scrollTo({ top: 0, behavior: "instant" });
                      }}
                    >
                      阅读发布版本
                    </Button>
                  </li>
                ))}
              </ul>
            ) : (
              <p>暂无可查看的历史发布版本。</p>
            )}
          </section>
        </>
      )}
    </>
  );
}
export default function PublicationPage() {
  const { pathname } = useLocation();
  const parts = pathname.replace(/\/+$/u, "").split("/");
  const kind: PublicationKind =
    parts[2] === "documents" ? "document" : "announcement";
  const id = kind === "document" ? parts[3] : parts[2];
  useEffect(() => {
    document.title = "公告与文件 · 15班史记";
  }, [pathname]);
  return (
    <div className="publication-page editorial-page-grid">
      {id ? (
        validId(kind, id) ? (
          <PublicationDetails kind={kind} id={id} />
        ) : (
          <>
            <Breadcrumb
              parents={[
                { label: "公告与文件", to: "/announcements" },
                ...(kind === "document"
                  ? [{ label: "委员会文件", to: "/announcements/documents" }]
                  : []),
              ]}
              current="记录不可读取"
            />
            <ErrorState title="该发布记录不可读取" />
          </>
        )
      ) : (
        <PublicationList kind={kind} />
      )}
    </div>
  );
}
