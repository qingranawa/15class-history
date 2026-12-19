import { useSession } from "@/session/session-context";

import { Button } from "@/components/ui/button";

type SessionNoticeProps = {
  display?: "standard" | "compact";
};

export function SessionNotice({ display = "standard" }: SessionNoticeProps) {
  const { snapshot, retryRestore } = useSession();
  const fault = snapshot.fault;
  if (!fault) return null;
  const retry = fault === "module" || fault === "network" || fault === "service";
  const message = {
    module: "登录组件未能加载。已暂停读取账户资料。",
    network: "网络问题导致登录状态未能确认。已暂停读取账户资料。",
    service: "服务暂时未能确认登录状态。已暂停读取账户资料。",
    expired: "登录凭据已失效，请重新登录。",
    scope: "此凭据不适用于当前入口，请使用对应账户重新登录。",
  }[fault];

  if (display === "compact") {
    return (
      <details className="site-session-notice site-session-notice--compact">
        <summary aria-label={`会话异常：${message}`}>提示</summary>
        <div className="site-session-notice__popover" role={retry ? "alert" : "status"}>
          <p className="site-session-notice__message">{message}</p>
          <div className="site-session-notice__actions">
            {retry && (
              <Button variant="unstyled" type="button" className="site-account-status__button" onClick={retryRestore}>
                重试确认登录
              </Button>
            )}
            {fault === "module" && (
              <Button variant="unstyled" type="button" className="site-account-status__button" onClick={() => window.location.reload()}>
                重新载入页面
              </Button>
            )}
            {fault === "expired" || fault === "scope" ? (
              <a className="site-session-notice__login" href="/login.html">重新登录</a>
            ) : null}
          </div>
        </div>
      </details>
    );
  }

  return (
    <div
      className="site-session-status site-session-notice"
      role={retry ? "alert" : "status"}
    >
      <span className="site-session-notice__message">{message}</span>
      {retry && (
        <div className="site-session-notice__actions">
          <Button variant="unstyled"
            type="button"
            className="site-account-status__button"
            onClick={retryRestore}
          >
            重试确认登录
          </Button>
          {fault === "module" && (
            <Button variant="unstyled"
              type="button"
              className="site-account-status__button"
              onClick={() => window.location.reload()}
            >
              重新载入页面
            </Button>
          )}
        </div>
      )}
    </div>
  );
}
