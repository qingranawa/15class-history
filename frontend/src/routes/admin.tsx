import { lazy, Suspense } from "react";
import { useLocation } from "react-router";
import { lazyQuerySurface } from "@/api/lazy-query-surface";
import { LoadingState } from "@/components/ui/states";
import { useSession } from "@/session/session-context";
import { isStaffRole } from "@/session/staff-roles";
import { NotFoundPage } from "./not-found";

const AdminPage = lazyQuerySurface(() =>
  import("@/features/admin/AdminPage").then(({ AdminPage }) => AdminPage),
);
const AdminLogin = lazy(() =>
  import("@/features/account/LoginPage").then(({ LoginPage }) => ({
    default: LoginPage,
  })),
);

export function AdminRoute() {
  const { pathname } = useLocation();
  const { snapshot } = useSession();
  if (pathname !== "/admin") return <NotFoundPage />;
  if (snapshot.status === "restoring" && !snapshot.fault)
    return <LoadingState label="正在验证管理账户" />;
  if (!snapshot.identity || !isStaffRole(snapshot.identity.role))
    return (
      <Suspense fallback={<LoadingState label="正在加载管理登录" />}>
        <AdminLogin mode="admin" />
      </Suspense>
    );
  return <AdminPage />;
}
