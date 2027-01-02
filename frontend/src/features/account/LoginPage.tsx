import { Link } from "react-router";
import { useRouteNavigate, useRouteSearch } from "@/app/navigation";
import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { ArrowLeft, ArrowRight, ArrowUpRight } from "lucide-react";
import { PasswordInput } from "@/components/ui/password-input";
import { LoadingState } from "@/components/ui/states";
import { SessionNotice } from "@/components/shared/SessionNotice";
import { useSession } from "@/session/session-context";
import { accountError } from "./account-errors";
import { ApiError } from "@/api/transport";
import { accountReturnPath } from "./return-url";
import { useLocalRequest } from "./use-local-request";
import "./account.css";
import "./editorial-auth.css";
import "./security/security-ui.css";
import SignInMethods, { Turnstile } from "./security/SignInMethods";
import { useAuthCapabilities } from "./security/use-auth-capabilities";
type PendingFactorView = typeof import("./security/PendingFactor").default;
import {
  outcomeSchema,
  type AuthOutcome,
  type PendingOutcome,
} from "./security/auth-ui-contract";
import { volumeIdentity } from "@/components/shared/volume-identity";

import { Input } from "@/components/ui/controls";

import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";

const siteTabs = [
  ["login", "登录"],
  ["register", "注册"],
] as const;
const adminTabs = [["login", "登录"]] as const;
type Tab = (typeof siteTabs)[number][0];
type Notice = { text: string; error?: boolean };
const read = (data: FormData, name: string) => String(data.get(name) ?? "");
const validUsername = (value: string) =>
  value.length >= 2 &&
  value.length <= 50 &&
  !/[\u3400-\u4dbf\u4e00-\u9fff]/.test(value);

function AuthLayout({
  children,
  navigation,
  verification,
}: {
  children: React.ReactNode;
  navigation?: React.ReactNode;
  verification?: boolean;
}) {
  const brandTitle = useId();
  return (
    <main
      className={`auth-layout editorial-auth${verification ? " editorial-auth--verification" : ""}`}
      aria-labelledby={brandTitle}
    >
      <header className="editorial-auth__mast">
        {verification ? (
          <>
            <h1 id={brandTitle}>{volumeIdentity.title}</h1>
            <span>账户服务</span>
          </>
        ) : (
          <>
            {navigation ?? (
              <Link className="auth-layout__back" to="/">
                <ArrowLeft size={18} aria-hidden="true" /> 返回首页
              </Link>
            )}
            <span>{volumeIdentity.verticalTitle} · 账户服务</span>
          </>
        )}
      </header>
      <div className="editorial-auth__spread">
        {!verification && (
          <section className="editorial-auth__brand" aria-label="班史编纂理念">
            <span className="editorial-auth__mark" aria-hidden="true" />
            <p className="editorial-auth__eyebrow" lang="en">
              THE EDITORIAL OFFICE
            </p>
            <p className="editorial-auth__title">
              执笔记史，
              <br />
              以文存真<span>。</span>
            </p>
            <h1
              className="editorial-auth__identity"
              id={brandTitle}
              aria-label={volumeIdentity.title}
            >
              {volumeIdentity.verticalTitle} · 账户服务
            </h1>
          </section>
        )}
        <div className="auth-layout__body">{children}</div>
      </div>
      <footer className="editorial-auth__colophon">
        <span>{volumeIdentity.committee}</span>
        <span>秉笔直书 · 存史留真　{volumeIdentity.era}</span>
      </footer>
    </main>
  );
}

export function LoginPage({
  mode = "site",
  renderNavigation,
}: {
  mode?: "site" | "admin";
  renderNavigation?: (registration: boolean) => React.ReactNode;
}) {
  const auth = useSession();
  const { snapshot, signInSite, signInAdmin } = auth;
  const capabilities = useAuthCapabilities();
  const [methodMode, setMethodMode] = useState<"email" | "recovery" | null>(
    null,
  );
  const [challenge, setChallenge] = useState<PendingOutcome | null>(null);
  const [PendingFactor, setPendingFactor] = useState<PendingFactorView | null>(
    null,
  );
  const [factorLoadError, setFactorLoadError] = useState(false);
  function preparePendingFactor() {
    if (PendingFactor) return;
    setFactorLoadError(false);
    // Fetch component code during an actual sign-in action, not at page load.
    // This does not send a factor request or create any authentication state.
    void import("./security/PendingFactor").then(
      ({ default: Component }) => setPendingFactor(() => Component),
      () => setFactorLoadError(true),
    );
  }
  const [turnstileToken, setTurnstileToken] = useState("");
  const [widgetVersion, setWidgetVersion] = useState(0);
  const search = useRouteSearch();
  const navigate = useRouteNavigate();
  const id = useId();
  const loginUser = useRef<HTMLInputElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const operation = useLocalRequest();
  const tabs = mode === "admin" ? adminTabs : siteTabs;
  const [tab, setTab] = useState<Tab>("login");
  const [pending, setPending] = useState(false);
  const [prefill, setPrefill] = useState("");
  const [notice, setNotice] = useState<Notice | null>(null);
  const staged = !!challenge || methodMode !== null;

  useEffect(() => {
    document.title =
      mode === "admin" ? "管理登录 · 15班史记" : "登录与注册 · 15班史记";
  }, [mode]);
  const target = accountReturnPath(search.redirect, window.location.href);
  async function returnToSite() {
    // accountReturnPath has already validated origin and destination. Reuse the
    // verified site's in-memory session only on known ordinary site routes.
    // Special/legacy entrypoints retain their previous document navigation.
    const destination = new URL(target, window.location.href);
    if (
      [
        "/",
        "/account",
        "/guide",
        "/contribute",
        "/joinus",
        "/joinus/apply",
        "/principle",
        "/submit",
      ].includes(destination.pathname) &&
      !destination.searchParams.has("auth_return")
    ) {
      await navigate({ to: target, replace: true });
    } else {
      window.location.replace(target);
    }
  }

  const turnstileRequired =
    tab === "login"
      ? Boolean(capabilities?.turnstile.loginRequired)
      : Boolean(capabilities?.turnstile.registerRequired);
  const minPassword = capabilities?.passwordMinLength ?? 6,
    maxPassword = capabilities?.passwordMaxLength;
  const passwordWriteDisabled = capabilities?.passwordWriteEnabled === false;
  async function handleOutcome(outcome: AuthOutcome) {
    if (outcome.status !== "authenticated") {
      preparePendingFactor();
      setChallenge(outcome);
      setMethodMode(null);
      return;
    }
    const adapter = auth as typeof auth & {
      completeAuthentication?: (value: AuthOutcome) => Promise<void>;
    };
    if (!adapter.completeAuthentication)
      throw new Error("会话认证模块尚未配置");
    await adapter.completeAuthentication(outcome);
    if (mode === "site") await returnToSite();
  }
  function choose(next: Tab) {
    if (pending || next === tab) return;
    const oldForm = panel.current?.querySelector("form");
    oldForm?.reset();
    setNotice(null);
    setMethodMode(null);
    setChallenge(null);
    setTurnstileToken("");
    setTab(next);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const controller = operation.begin();
    if (!controller) return;
    const data = new FormData(form);
    const username = read(data, "username").trim();
    const password = read(data, "password");
    if (tab === "login") setPrefill(username);
    data.delete("password");
    form.reset();
    setPending(true);
    setNotice(null);
    try {
      if (tab !== "login" && !validUsername(username)) {
        setNotice({
          text: "账户名须为 2–50 个字符，不能含中文。",
          error: true,
        });
        return;
      }
      if (tab === "login") {
        if (!username || !password) {
          setNotice({ text: "请输入用户名和密码。", error: true });
          return;
        }
        preparePendingFactor();
        const result: unknown =
          mode === "admin"
            ? await (
                signInAdmin as (
                  u: string,
                  p: string,
                  s: AbortSignal,
                  t?: string,
                ) => Promise<unknown>
              )(
                username,
                password,
                controller.signal,
                turnstileToken || undefined,
              )
            : await (
                signInSite as (
                  u: string,
                  p: string,
                  s: AbortSignal,
                  t?: string,
                ) => Promise<unknown>
              )(
                username,
                password,
                controller.signal,
                turnstileToken || undefined,
              );
        if (controller.signal.aborted) return;
        const outcome = outcomeSchema.safeParse(result);
        if (outcome.success) {
          if (outcome.data.status !== "authenticated") {
            setChallenge(outcome.data);
            return;
          }
        } else if (
          result !== undefined &&
          (typeof result !== "object" || result === null || !("id" in result))
        )
          throw new Error("认证响应无效");
        if (mode === "site") await returnToSite();
        return;
      }
      // Registration/activation validation is needed only for a submitted
      // form. Do not load either the write client or the query cache here.
      if (passwordWriteDisabled) {
        setNotice({
          text: "当前暂不接受新密码注册，请稍后再试。",
          error: true,
        });
        return;
      }
      if (
        Array.from(password).length < minPassword ||
        (maxPassword != null && Array.from(password).length > maxPassword)
      ) {
        setNotice({
          text: "密码长度至少 " + minPassword + " 位。",
          error: true,
        });
        return;
      }
      const { registerAccount } = await import("./account-registration");
      if (controller.signal.aborted) return;
      await registerAccount(
        username,
        password,
        controller.signal,
        turnstileToken || undefined,
      );
      if (controller.signal.aborted) return;
      setPrefill(username);
      setTab("login");
      setNotice({ text: "注册成功，请登录。" });
    } catch (error) {
      if (!controller.signal.aborted) {
        setNotice({
          text:
            mode === "admin" &&
            error instanceof ApiError &&
            error.status === 403
              ? "管理系统仅限编纂委员访问，普通账户请从站点入口登录。"
              : accountError(error, tab),
          error: true,
        });
        if (tab === "login" && loginUser.current)
          loginUser.current.value = username;
      }
    } finally {
      setTurnstileToken("");
      setWidgetVersion((value) => value + 1);
      operation.end(controller);
      if (!controller.signal.aborted) setPending(false);
    }
  }

  return (
    <AuthLayout
      verification={!!challenge}
      navigation={renderNavigation?.(tab === "register")}
    >
      <section
        className="login-page"
        aria-labelledby={
          snapshot.status === "restoring" && !snapshot.fault
            ? undefined
            : `${id}-title`
        }
        aria-label={
          snapshot.status === "restoring" && !snapshot.fault
            ? "账户操作"
            : undefined
        }
      >
        <div className="login-card">
          {!challenge && (
            <header className="login-brand">
              <p className="editorial-auth__number">
                <span lang="en">
                  {staged ? "02 / SECURITY CHECK" : "01 / ACCOUNT ACCESS"}
                </span>
                <span>卷外事务</span>
              </p>
            </header>
          )}
          {((mode === "admin" && !staged) || snapshot.fault === "module") && (
            <SessionNotice />
          )}
          {snapshot.status === "restoring" && !snapshot.fault ? (
            <LoadingState label="正在确认登录状态" />
          ) : (
            <>
              {snapshot.status === "authenticated" && (
                <p className="login-existing">
                  当前已登录为 {snapshot.identity?.username}。
                  <Link to={target}>继续访问</Link>
                </p>
              )}
              {!staged && (
                <Tabs
                  value={tab}
                  onValueChange={(next) => choose(next as Tab)}
                  ariaLabel="账户操作"
                >
                  <TabsList className="login-tabs">
                    {tabs.map(([name, label]) => (
                      <TabsTrigger key={name} value={name} disabled={pending}>
                        <span id={name === tab ? `${id}-title` : undefined}>
                          {mode === "admin" ? "管理登录" : `${label}账户`}
                        </span>
                        {name !== tab && (
                          <ArrowUpRight size={14} aria-hidden="true" />
                        )}
                      </TabsTrigger>
                    ))}
                  </TabsList>
                  <p className="account-secondary">
                    {mode === "admin"
                      ? "登录管理工作台，继续班史编纂。"
                      : tab === "register"
                        ? "注册账户，开启你的班史之旅。"
                        : "欢迎回到十五班史记。"}
                  </p>
                  {tabs.map(([name]) => (
                    <TabsContent
                      key={name}
                      value={name}
                      className="login-tab-panel"
                      ref={tab === name ? panel : undefined}
                    >
                      {tab === name && (
                        <>
                          {
                            <form
                              className="account-form"
                              method="post"
                              onSubmit={(event) => {
                                void submit(event);
                              }}
                            >
                              <fieldset disabled={pending}>
                                <label>
                                  <span className="editorial-auth__field-title">
                                    用户名{" "}
                                    <span lang="en" aria-hidden="true">
                                      USERNAME
                                    </span>
                                  </span>
                                  <Input
                                    aria-label="用户名"
                                    name="username"
                                    type="text"
                                    placeholder="请输入用户名"
                                    autoComplete={
                                      tab === "login" && capabilities?.passkey
                                        ? "username webauthn"
                                        : "username"
                                    }
                                    autoCapitalize="none"
                                    spellCheck={false}
                                    minLength={tab === "login" ? undefined : 2}
                                    maxLength={50}
                                    defaultValue={
                                      tab === "login" ? prefill : ""
                                    }
                                    ref={
                                      tab === "login" ? loginUser : undefined
                                    }
                                    required
                                    aria-describedby={
                                      tab === "register"
                                        ? `${id}-username-guide`
                                        : undefined
                                    }
                                  />
                                  {tab === "register" && (
                                    <small id={`${id}-username-guide`}>
                                      2–50 个字符，不能包含中文。
                                    </small>
                                  )}
                                </label>
                                <label>
                                  <span className="editorial-auth__field-title">
                                    密码{" "}
                                    <span lang="en" aria-hidden="true">
                                      PASSWORD
                                    </span>
                                  </span>
                                  <PasswordInput
                                    name="password"
                                    aria-label="密码"
                                    placeholder="请输入密码"
                                    autoComplete={
                                      tab === "login"
                                        ? "current-password"
                                        : "new-password"
                                    }
                                    minLength={
                                      tab === "register"
                                        ? minPassword
                                        : undefined
                                    }
                                    aria-describedby={
                                      tab === "register"
                                        ? `${id}-password-guide`
                                        : undefined
                                    }
                                    required
                                  />
                                  {tab === "register" && (
                                    <small id={`${id}-password-guide`}>
                                      {"至少 " +
                                        minPassword +
                                        " 位。可使用密码管理器生成。"}
                                    </small>
                                  )}
                                </label>
                                {tab === "register" &&
                                  passwordWriteDisabled && (
                                    <p
                                      role="status"
                                      className="account-secondary"
                                    >
                                      当前暂不接受新密码注册，现有账户仍可正常登录。
                                    </p>
                                  )}
                                {turnstileRequired &&
                                  !(
                                    tab === "register" && passwordWriteDisabled
                                  ) && (
                                    <Turnstile
                                      key={widgetVersion}
                                      siteKey={capabilities?.turnstile.siteKey}
                                      action={
                                        tab === "login"
                                          ? "auth_login"
                                          : "auth_register"
                                      }
                                      onToken={setTurnstileToken}
                                    />
                                  )}
                                <Button
                                  type="submit"
                                  className="login-submit"
                                  disabled={
                                    (turnstileRequired && !turnstileToken) ||
                                    (tab === "register" &&
                                      passwordWriteDisabled)
                                  }
                                >
                                  {pending
                                    ? "处理中…"
                                    : tab === "login"
                                      ? mode === "admin"
                                        ? "登录"
                                        : "登录账户"
                                      : "注册账户"}
                                  <ArrowRight size={18} aria-hidden="true" />
                                </Button>
                              </fieldset>
                              {tab === "register" && (
                                <p className="account-secondary">
                                  注册后可在账户页激活班级身份。
                                </p>
                              )}
                              {notice && (
                                <p
                                  className="account-notice"
                                  role={notice.error ? "alert" : "status"}
                                >
                                  {notice.text}
                                </p>
                              )}
                            </form>
                          }
                        </>
                      )}
                    </TabsContent>
                  ))}
                </Tabs>
              )}
              {challenge ? (
                PendingFactor ? (
                  <PendingFactor
                    key={challenge.transactionId}
                    headingId={`${id}-title`}
                    challenge={challenge}
                    onComplete={handleOutcome}
                    onCancel={() => setChallenge(null)}
                  />
                ) : factorLoadError ? (
                  <div className="auth-method-panel">
                    <p role="alert">身份验证界面暂时无法加载，请重试。</p>
                    <Button type="button" onClick={preparePendingFactor}>
                      重新加载
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() => setChallenge(null)}
                    >
                      返回登录
                    </Button>
                  </div>
                ) : (
                  <LoadingState label="正在加载身份验证" />
                )
              ) : (
                tab === "login" && (
                  <SignInMethods
                    headingId={`${id}-title`}
                    capabilities={capabilities}
                    mode={methodMode}
                    active={!pending}
                    onMode={(next) => {
                      if (next)
                        setPrefill(loginUser.current?.value.trim() ?? prefill);
                      setMethodMode(next);
                    }}
                    admin={mode === "admin"}
                    username={() => loginUser.current?.value.trim() ?? prefill}
                    onOutcome={handleOutcome}
                  />
                )
              )}
            </>
          )}
        </div>
      </section>
    </AuthLayout>
  );
}
