import { Breadcrumb } from "@/components/shared/Breadcrumb";
import { Link, useLocation } from "react-router";
import { lazy, Suspense, useCallback, useEffect, useRef } from "react";
import { LoadingState } from "@/components/ui/states";
import { useSession } from "@/session/session-context";
import { EditorProvider } from "./lifecycle";
import { loginUrl } from "./editorial-login-url";
import "./editorial.css";
import "./public-submission.css";

const SubmitPage = lazy(() =>
  import("./Materials").then((module) => ({ default: module.SubmitPage })),
);

export function SubmitRoute() {
  const { snapshot } = useSession();
  const location = useLocation();
  const form = useRef<HTMLFormElement>(null);
  // A quick history return can keep the currently rendered form mounted
  // while a lazy destination is loading. Discard fields when confirmed.
  const discardDraft = useCallback(() => form.current?.reset(), []);
  useEffect(() => {
    document.title = "提交草稿 · 15班史记";
  }, []);
  return (
    <div className="editorial-shell editorial-submission public-submission">
      <Breadcrumb current="提交草稿" />
      {snapshot.status === "restoring" ? (
        <LoadingState label="正在检查登录状态…" />
      ) : snapshot.identity ? (
        <EditorProvider key={snapshot.epoch} onNavigationDiscard={discardDraft}>
          <Suspense fallback={<LoadingState label="正在加载投稿表单" />}>
            <SubmitPage formRef={form} />
          </Suspense>
        </EditorProvider>
      ) : (
        <article className="submission-page">
          <header className="submission-header">
            <p className="submission-eyebrow" lang="en">
              MANUSCRIPT SUBMISSION
            </p>
            <h1>
              提交草稿<span>。</span>
            </h1>
            <p className="submission-intro">
              记录你所见、所闻、所经历的班级往事。
            </p>
          </header>
          <p>
            投稿需要登录。
            <Link className="text-link" to={loginUrl(location)}>
              登录账户
            </Link>
          </p>
        </article>
      )}
    </div>
  );
}
