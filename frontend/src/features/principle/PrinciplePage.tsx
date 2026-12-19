import {
  Component,
  lazy,
  Suspense,
  useEffect,
  useState,
  type ReactNode,
} from "react";
import { ExternalLink, FileText } from "lucide-react";
import { Button } from "@/components/ui/button";
import { LoadingState } from "@/components/ui/states";
import "./principle.css";

const PrincipleViewer = lazy(() => import("./PrincipleViewer"));
const documentUrl = "/documents/principle.pdf";
const sourceUrl = "https://docs.qq.com/pdf/DR01pR3Zac1Z6SVhr";

type DocumentState =
  | { status: "loading" }
  | { status: "ready"; bytes: ArrayBuffer }
  | { status: "missing" | "error" };

class ViewerBoundary extends Component<
  { children: ReactNode; onError: () => void },
  { failed: boolean }
> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch() {
    this.props.onError();
  }

  render() {
    return this.state.failed ? null : this.props.children;
  }
}

export function PrinciplePage() {
  const [attempt, setAttempt] = useState(0);
  const [document, setDocument] = useState<DocumentState>({
    status: "loading",
  });

  useEffect(() => {
    const previousTitle = window.document.title;
    const description = window.document.querySelector<HTMLMetaElement>(
      'meta[name="description"]',
    );
    const previousDescription = description?.content;
    const meta = description ?? window.document.createElement("meta");
    meta.name = "description";
    meta.content = "《15班史记》编纂宪章的站内存档与在线阅读。";
    if (!description) window.document.head.append(meta);
    window.document.title = "编纂宪章 · 15班史记";
    return () => {
      window.document.title = previousTitle;
      if (description) description.content = previousDescription ?? "";
      else meta.remove();
    };
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    setDocument({ status: "loading" });
    async function load() {
      try {
        const response = await fetch(documentUrl, {
          signal: controller.signal,
          cache: "no-cache",
          headers: { Accept: "application/pdf" },
        });
        if (response.status === 404 || response.status === 410) {
          if (!controller.signal.aborted) setDocument({ status: "missing" });
          return;
        }
        if (!response.ok) throw new Error("Document request failed");
        const bytes = await response.arrayBuffer();
        // Pages may return the SPA entry for a missing static asset.
        const signature = new TextDecoder("ascii").decode(bytes.slice(0, 5));
        if (signature !== "%PDF-") {
          if (!controller.signal.aborted) {
            setDocument({
              status: response.headers
                .get("content-type")
                ?.includes("text/html")
                ? "missing"
                : "error",
            });
          }
          return;
        }
        if (!controller.signal.aborted) setDocument({ status: "ready", bytes });
      } catch {
        if (!controller.signal.aborted) setDocument({ status: "error" });
      }
    }
    void load();
    return () => controller.abort();
  }, [attempt]);

  const retry = () => setAttempt((value) => value + 1);

  return (
    <section className="principle-page" aria-labelledby="principle-title">
      <div className="principle-page__heading">
        <h1 id="principle-title">编纂宪章</h1>
        <a
          className="principle-page__external"
          href={sourceUrl}
          target="_blank"
          rel="noopener noreferrer"
        >
          <ExternalLink size={16} aria-hidden="true" />
          在腾讯文档中打开
        </a>
      </div>
      <div className="principle-page__reader">
        {document.status === "loading" ? (
          <LoadingState label="正在加载宪章文件" />
        ) : document.status === "ready" ? (
          <ViewerBoundary
            key={attempt}
            onError={() => setDocument({ status: "error" })}
          >
            <Suspense fallback={<LoadingState label="正在加载阅读器" />}>
              <PrincipleViewer
                bytes={document.bytes}
                onError={() => setDocument({ status: "error" })}
              />
            </Suspense>
          </ViewerBoundary>
        ) : (
          <div
            className="principle-page__message"
            role={document.status === "error" ? "alert" : "status"}
          >
            <FileText size={32} strokeWidth={1.5} aria-hidden="true" />
            <h2>
              {document.status === "missing"
                ? "站内宪章文件尚未提供"
                : "宪章阅读器加载失败"}
            </h2>
            <p>
              {document.status === "missing"
                ? "可先在腾讯文档中阅读宪章。"
                : "请重试，或前往腾讯文档阅读。"}
            </p>
            <Button type="button" variant="outline" onClick={retry}>
              重试
            </Button>
          </div>
        )}
      </div>
      <p className="principle-page__note">
        本文档为站内存档版本，最新版本以腾讯文档原文为准。
      </p>
    </section>
  );
}
