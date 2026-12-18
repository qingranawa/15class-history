import { useSession } from "@/session/session-context";

export function SessionNotice() {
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
  return (
    <div
      className="site-session-status site-session-notice"
      role={retry ? "alert" : "status"}
    >
      <span className="site-session-notice__message">{message}</span>
      {retry && (
        <div className="site-session-notice__actions">
          <button
            type="button"
            className="site-account-status__button"
            onClick={retryRestore}
          >
            重试确认登录
          </button>
          {fault === "module" && (
            <button
              type="button"
              className="site-account-status__button"
              onClick={() => window.location.reload()}
            >
              重新载入页面
            </button>
          )}
        </div>
      )}
    </div>
  );
}
