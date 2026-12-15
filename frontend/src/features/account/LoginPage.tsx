import { useRouterState, useSearch } from "@tanstack/react-router";
import { useEffect, useId, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { buttonBaseClasses, buttonLargeClasses, buttonPrimaryClasses } from "@/components/ui/button-classes";
import { LoadingState } from "@/components/ui/states";
import { useSession } from "@/session/session-context";
import { accountError } from "./account-errors";
import { accountReturnPath } from "./return-url";
import { useLocalRequest } from "./use-local-request";
import "./account.css";

const tabs = [
  ["login", "登录"], ["register", "注册"], ["activation", "班级身份激活"],
] as const;
type Tab = (typeof tabs)[number][0];
type Notice = { text: string; error?: boolean };
const read = (data: FormData, name: string) => String(data.get(name) ?? "");
const validUsername = (value: string) => value.length >= 2 && value.length <= 50 &&
  !/[\u3400-\u4dbf\u4e00-\u9fff]/.test(value);

export function LoginPage() {
  const { snapshot, signInSite } = useSession();
  const search = useSearch({ strict: false });
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  const id = useId();
  const loginUser = useRef<HTMLInputElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const operation = useLocalRequest();
  const [tab, setTab] = useState<Tab>("login");
  const [pending, setPending] = useState(false);
  const [prefill, setPrefill] = useState("");
  const [notice, setNotice] = useState<Notice | null>(null);

  useEffect(() => { document.title = "登录与注册 · 15班史记"; }, []);
  const home = pathname.startsWith("/history/") ? "/history/index.html" : "/";
  const target = accountReturnPath(search.redirect, window.location.href);

  function choose(next: Tab) {
    if (pending || next === tab) return;
    const oldForm = panel.current?.querySelector("form");
    oldForm?.reset();
    setNotice(null);
    setTab(next);
  }

  function switchByKey(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    if (pending || event.altKey || event.ctrlKey || event.metaKey) return;
    const next = event.key === "ArrowLeft" ? (index + tabs.length - 1) % tabs.length
      : event.key === "ArrowRight" ? (index + 1) % tabs.length
        : event.key === "Home" ? 0 : event.key === "End" ? tabs.length - 1 : -1;
    if (next < 0) return;
    const choice = tabs[next];
    if (!choice) return;
    event.preventDefault();
    choose(choice[0]);
    tabRefs.current[next]?.focus();
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const controller = operation.begin();
    if (!controller) return;
    const data = new FormData(form);
    const username = read(data, "username").trim();
    const password = read(data, "password");
    const examNo = read(data, "examNo").trim();
    const legalName = read(data, "legalName").trim();
    const activationCredential = read(data, "activationCredential");
    // Keep credentials only for this request; do not carry them into another tab.
    data.delete("password");
    data.delete("examNo");
    data.delete("legalName");
    data.delete("activationCredential");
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
      const { registerAccount, activateAccount } = await import("./account-registration");
      if (controller.signal.aborted) return;
      if (tab === "register") {
        await registerAccount(username, password, controller.signal);
      } else {
        await activateAccount({ username, password, examNo, legalName, activationCredential }, controller.signal);
      }
      if (controller.signal.aborted) return;
      setPrefill(username);
      setTab("login");
      setNotice({ text: tab === "register" ? "注册成功，请登录。" : "身份激活成功，请登录。" });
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
    <section className="login-page" aria-labelledby={`${id}-title`}>
      <div className="login-card">
        <a className="login-back" href={home}>← 返回班史</a>
        <h1 id={`${id}-title`}><span aria-hidden="true">🔑 </span>账户登录</h1>
        <p className="account-secondary">登录后可以提交班级史事素材。</p>
        {snapshot.status === "restoring" ? <LoadingState label="正在确认登录状态" /> : (
          <>
            {snapshot.status === "authenticated" && (
              <p className="login-existing">
                当前已登录为 {snapshot.identity?.username}。
                <a href={target}>继续访问</a>
              </p>
            )}
            <div className="login-tabs" role="tablist" aria-label="账户操作">
              {tabs.map(([name, label], index) => (
                <button
                  type="button" role="tab" key={name} id={`${id}-${name}-tab`}
                  aria-selected={tab === name} aria-controls={`${id}-${name}-panel`}
                  tabIndex={tab === name ? 0 : -1} aria-disabled={pending}
                  ref={(node) => { tabRefs.current[index] = node; }}
                  onClick={() => choose(name)} onKeyDown={(event) => switchByKey(event, index)}
                >
                  {label}
                </button>
              ))}
            </div>
            {tabs.map(([name]) => (
              <div
                key={name} id={`${id}-${name}-panel`} hidden={tab !== name} role="tabpanel"
                aria-labelledby={`${id}-${name}-tab`} ref={tab === name ? panel : undefined}
              >
                {tab === name && (
                  <form className="account-form" method="post" onSubmit={(event) => { void submit(event); }}>
                    <fieldset disabled={pending}>
                      {tab === "activation" && (
                        <>
                          <label>考号
                            <input name="examNo" inputMode="numeric" autoComplete="off" required
                              pattern="04242515(0[1-9]|[1-5][0-9]|60)" />
                          </label>
                          <label>名册登记姓名
                            <input name="legalName" autoComplete="off" maxLength={80} required />
                          </label>
                          <label>一次性激活凭据
                            <input name="activationCredential" type="password" autoComplete="off"
                              minLength={24} maxLength={200} required />
                          </label>
                        </>
                      )}
                      <label>{tab === "activation" ? "账户名（英文或拼音）" : "用户名"}
                        <input
                          name="username" type="text" autoComplete="username" autoCapitalize="none"
                          spellCheck={false} minLength={tab === "login" ? undefined : 2} maxLength={50}
                          defaultValue={tab === "login" ? prefill : ""} ref={tab === "login" ? loginUser : undefined}
                          required
                        />
                      </label>
                      <label>{tab === "activation" ? "账户密码（至少 8 位）" : "密码"}
                        <input
                          name="password" type="password"
                          autoComplete={tab === "login" ? "current-password" : "new-password"}
                          minLength={tab === "register" ? 6 : tab === "activation" ? 8 : undefined} required
                        />
                      </label>
                      <button type="submit" data-slot="button" className={`${buttonBaseClasses} ${buttonPrimaryClasses} ${buttonLargeClasses}`}>
                        {pending ? "处理中…" : tab === "login" ? "登录并返回班史"
                          : tab === "register" ? "注册账户" : "验证并激活班级身份"}
                      </button>
                    </fieldset>
                    <p className="account-secondary">
                      {tab === "login" ? "普通用户可登录查看并投稿。编纂委员请从管理后台进入管理面板。"
                        : tab === "register" ? "用户名不能包含中文，密码至少 6 位。"
                          : "激活凭据由编纂委员会单独发放，考号与姓名须与名册完全一致。"}
                    </p>
                    {notice && <p className="account-notice" role={notice.error ? "alert" : "status"}>{notice.text}</p>}
                  </form>
                )}
              </div>
            ))}
          </>
        )}
      </div>
    </section>
  );
}
