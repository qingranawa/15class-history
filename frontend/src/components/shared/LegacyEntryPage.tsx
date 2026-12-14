import { Link, useParams, useSearch } from "@tanstack/react-router";
import { lazy, Suspense, useEffect } from "react";
import { getLegacyPage, type LegacySearch } from "@/app/legacy-routing";
import { LoadingState } from "@/components/ui/states";
import { lazyQuerySurface } from "@/api/lazy-query-surface";

const AdminPage = lazyQuerySurface(() => import("@/features/admin/AdminPage").then(({ AdminPage }) => AdminPage));
const InformationPage = lazy(() => import("@/features/information/InformationPage").then(({ InformationPage }) => ({ default: InformationPage })));
const LoginPage = lazy(() => import("@/features/account/LoginPage").then(({ LoginPage }) => ({ default: LoginPage })));
const SubmitRoute = lazyQuerySurface(() => import("@/features/editorial/EditorialEntry").then(({ SubmitRoute }) => SubmitRoute));
const EditorialEntry = lazyQuerySurface(() => import("@/features/editorial/EditorialEntry").then(({ EditorialEntry }) => EditorialEntry));
const AccountPage = lazyQuerySurface(() => import("@/features/account/AccountPage").then(({ AccountPage }) => AccountPage));

export function LegacyEntryPage() {
  const { legacyPath } = useParams({ strict: false }) as { legacyPath: string };
  const search = useSearch({ strict: false }) as LegacySearch;
  const page = getLegacyPage(legacyPath);

  useEffect(() => {
    document.title = page
      ? `${page.title} · 15班史记`
      : "未找到页面 · 15班史记";
  }, [page]);

  if (!page) {
    return (
      <section className="content-panel" aria-labelledby="not-found-title">
        <p className="eyebrow">班史 2.0 · 页面导航</p>
        <h1 id="not-found-title">未找到页面</h1>
        <p>这个旧入口不在当前班史路由清单中。</p>
        <Link className="text-link" to="/" search={() => ({})}>
          返回班史首页
        </Link>
      </section>
    );
  }

  if (legacyPath === "login.html" || legacyPath === "account.html") {
    return (
      <Suspense fallback={<LoadingState label="正在加载账户页面" />}>
        {legacyPath === "login.html" ? <LoginPage /> : <AccountPage />}
      </Suspense>
    );
  }

  if (legacyPath === "submit.html" || legacyPath === "editorial.html") {
    return (
      <Suspense fallback={<LoadingState label="正在加载班史编纂页面" />}>
        {legacyPath === "submit.html" ? <SubmitRoute /> : <EditorialEntry />}
      </Suspense>
    );
  }

  if (legacyPath === "admin.html") {
    return <Suspense fallback={<LoadingState label="正在加载管理工作台" />}><AdminPage /></Suspense>;
  }
  if (legacyPath === "guide.html" || legacyPath === "disclaimer.html" ||
      legacyPath === "contribute.html" || legacyPath === "joinus.html") {
    return (
      <Suspense fallback={<LoadingState label="正在加载说明页" />}><InformationPage page={legacyPath} /></Suspense>
    );
  }

  const preservedKeys = [
    "redirect",
    "embedded",
    "own",
    "tab",
    "year",
    "semester",
    "source",
  ].filter((key) => search[key] !== undefined);

  return (
    <section className="content-panel" aria-labelledby="legacy-page-title">
      <p className="eyebrow">旧入口兼容 · {page.section}</p>
      <h1 id="legacy-page-title">{page.title}</h1>
      <p>
        此入口及其 URL 参数已接入 React
        路由。此批次只迁移应用外壳、全局导航和地址兼容；
        不显示模拟表单或业务数据。
      </p>
      <p className="migration-notice" role="status">
        此 React 预览只保留该旧 URL
        和入口参数，不提供页面业务操作；当前生产旧版仍承载尚未迁移的业务。
      </p>
      {preservedKeys.length > 0 && (
        <p className="route-detail">
          已保留入口参数：{preservedKeys.join("、")}
        </p>
      )}
      <Link className="text-link" to="/" search={() => ({})}>
        返回班史首页
      </Link>
    </section>
  );
}
