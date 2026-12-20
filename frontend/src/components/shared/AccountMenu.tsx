import { Link } from "@tanstack/react-router";
import {
  ChevronDown,
  LogOut,
  Settings,
  ShieldCheck,
  UserRound,
} from "lucide-react";
import { useEffect, useRef } from "react";
import { useSession } from "@/session/session-context";
import { isStaffRole, permissionLabel, roleLabel } from "@/session/staff-roles";
import { canSignOutWithUnsavedWork } from "@/app/before-session-exit";
import "./account-menu.css";

export function AccountMenu() {
  const { snapshot, signOut } = useSession();
  const ref = useRef<HTMLDetailsElement>(null);
  const identity = snapshot.identity;
  useEffect(() => {
    const close = (event: PointerEvent) => {
      if (
        ref.current?.open &&
        event.target instanceof Node &&
        !ref.current.contains(event.target)
      )
        ref.current.open = false;
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape" && ref.current?.open) {
        ref.current.open = false;
        ref.current.querySelector("summary")?.focus();
      }
    };
    document.addEventListener("pointerdown", close);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", close);
      document.removeEventListener("keydown", escape);
    };
  }, []);
  if (!identity) return null;
  const close = () => {
    if (ref.current) ref.current.open = false;
  };
  return (
    <details className="account-menu" ref={ref}>
      <summary aria-label={`账户菜单：${identity.username}`}>
        <UserRound size={18} aria-hidden="true" />
        <span>{identity.username}</span>
        <ChevronDown size={16} aria-hidden="true" />
      </summary>
      <div className="account-menu__panel">
        <div className="account-menu__identity">
          <strong>{identity.username}</strong>
          <span>{roleLabel(identity.role)}</span>
          <span>{permissionLabel(identity.role, identity.accessLevel)}</span>
        </div>
        <Link to="/account" onClick={close}>
          <Settings size={18} aria-hidden="true" />
          账户设置
        </Link>
        {isStaffRole(identity.role) && (
          <Link to="/admin" search={{}} onClick={close}>
            <ShieldCheck size={18} aria-hidden="true" />
            管理后台
          </Link>
        )}
        <button
          type="button"
          onClick={() => {
            if (canSignOutWithUnsavedWork()) {
              close();
              void signOut();
            }
          }}
        >
          <LogOut size={18} aria-hidden="true" />
          退出登录
        </button>
      </div>
    </details>
  );
}
