import { useRouterState, useSearch } from "@tanstack/react-router";
import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { Eye, EyeOff } from "lucide-react";
import { LoadingState } from "@/components/ui/states";
import { SessionNotice } from "@/components/shared/SessionNotice";
import { useSession } from "@/session/session-context";
import { accountError } from "./account-errors";
import { accountReturnPath } from "./return-url";
import { useLocalRequest } from "./use-local-request";
import "./account.css";

import { Input } from "@/components/ui/controls";

import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";

const tabs = [
  ["login", "登录"],
  ["register", "注册"],
] as const;
type Tab = (typeof tabs)[number][0];
type Notice = { text: string; error?: boolean };
const read = (data: FormData, name: string) => String(data.get(name) ?? "");
const validUsername = (value: string) => value.length >= 2 && value.length <= 50 &&
  !/[\u3400-\u4dbf\u4e00-\u9fff]/.test(value);

function AuthLayout({ children, home }: { children: React.ReactNode; home: string }) {
  return <main className="auth-layout">
    <a className="auth-layout__back" href={home}>← 返回首页</a>
    <div className="auth-layout__body">{children}<p className="auth-layout__motto">笔落惊风雨，史成泣鬼神</p></div>
  </main>;
}

export function LoginPage() {
  const { snapshot, signInSite } = useSession();
  const search = useSearch({ strict: false });
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  const id = useId();
  const loginUser = useRef<HTMLInputElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const operation = useLocalRequest();
  const [tab, setTab] = useState<Tab>("login");
  const [pending, setPending] = useState(false);
  const [prefill, setPrefill] = useState("");
  const [notice, setNotice] = useState<Notice | null>(null);
  const [showPassword, setShowPassword] = useState(false);

  useEffect(() => { document.title = "登录与注册 · 15班史记"; }, []);
  const home = pathname.startsWith("/history/") ? "/history/index.html" : "/";
  const target = accountReturnPath(search.redirect, window.location.href);

  function choose(next: Tab) {
    if (pending || next === tab) return;
    const oldForm = panel.current?.querySelector("form");
    oldForm?.reset();
    setNotice(null);
    setShowPassword(false);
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
    data.delete("password");
    form.reset();
    setPending(true);
    setNotice(null);
    try {
      if (tab !== "login" && !validUsername(username)) {
        setNotice({ text: "账户名须为 2–50 个字符，不能含中文。", error: true });
        return;
      }
      if (tab === "login") {
        if (!username || !password) {
          setNotice({ text: "请输入用户名和密码。", error: true });
          return;
        }
        await signInSite(username, password, controller.signal);
        if (!controller.signal.aborted) window.location.replace(target);
        return;
      }
      // Registration/activation validation is needed only for a submitted
      // form. Do not load either the write client or the query cache here.
      const { registerAccount } = await import("./account-registration");
      if (controller.signal.aborted) return;
      await registerAccount(username, password, controller.signal);
      if (controller.signal.aborted) return;
      setPrefill(username);
      setTab("login");
      setNotice({ text: "注册成功，请登录。" });
    } catch (error) {
      if (!controller.signal.aborted) {
        setNotice({ text: accountError(error, tab), error: true });
        if (tab === "login" && loginUser.current) loginUser.current.value = username;
      }
    } finally {
      operation.end(controller);
      if (!controller.signal.aborted) setPending(false);
    }
  }

  return (
    <AuthLayout home={home}>
      <section className="login-page" aria-labelledby={`${id}-title`}>
        <div className="login-card">
          <header className="login-brand">
            <p>2025级十五班 · 数字班史</p>
            <h1 id={`${id}-title`}>15班史记</h1>
            <p className="account-secondary">登录账户，继续你的班史之旅。</p>
          </header>
          <SessionNotice />
          {snapshot.status === "restoring" ? (
            <LoadingState label="正在确认登录状态" />
          ) : (
            <>
              {snapshot.status === "authenticated" && (
                <p className="login-existing">
                  当前已登录为 {snapshot.identity?.username}。
                  <a href={target}>继续访问</a>
                </p>
              )}
              <Tabs
                value={tab}
                onValueChange={(next) => choose(next as Tab)}
                ariaLabel="账户操作"
              >
                <TabsList className="login-tabs">
                  {tabs.map(([name, label]) => (
                    <TabsTrigger key={name} value={name} disabled={pending}>
                      {label}
                    </TabsTrigger>
                  ))}
                </TabsList>
                {tabs.map(([name]) => (
                  <TabsContent
                    key={name}
                    value={name}
                    className="login-tab-panel"
                    ref={tab === name ? panel : undefined}
                  >
                    {tab === name && (
                      <form
                        className="account-form"
                        method="post"
                        onSubmit={(event) => {
                          void submit(event);
                        }}
                      >
                        <fieldset disabled={pending}>
                          <label>
                            用户名
                            <Input
                              name="username"
                              type="text"
                              placeholder="请输入用户名"
                              autoComplete="username"
                              autoCapitalize="none"
                              spellCheck={false}
                              minLength={tab === "login" ? undefined : 2}
                              maxLength={50}
                              defaultValue={tab === "login" ? prefill : ""}
                              ref={tab === "login" ? loginUser : undefined}
                              required
                            />
                          </label>
                          <label>
                            密码
                            <span className="login-password">
                              <Input
                                name="password"
                                type={showPassword ? "text" : "password"}
                                placeholder="请输入密码"
                                autoComplete={
                                  tab === "login"
                                    ? "current-password"
                                    : "new-password"
                                }
                                minLength={tab === "register" ? 6 : undefined}
                                required
                              />
                              <Button
                                type="button"
                                variant="ghost"
                                size="icon"
                                className="login-password__toggle"
                                aria-label={
                                  showPassword ? "隐藏密码" : "显示密码"
                                }
                                aria-pressed={showPassword}
                                onClick={() =>
                                  setShowPassword((shown) => !shown)
                                }
                              >
                                {showPassword ? (
                                  <EyeOff size={18} />
                                ) : (
                                  <Eye size={18} />
                                )}
                              </Button>
                            </span>
                          </label>
                          <Button type="submit" className="login-submit">
                            {pending
                              ? "处理中…"
                              : tab === "login"
                                ? "登录"
                                : "注册账户"}
                          </Button>
                        </fieldset>
                        {tab === "register" && (
                          <p className="account-secondary">
                            用户名不能包含中文，密码至少 6
                            位。注册后可在账户页激活班级身份。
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
                    )}
                  </TabsContent>
                ))}
              </Tabs>
            </>
          )}
        </div>
      </section>
    </AuthLayout>
  );
}
