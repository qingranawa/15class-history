import { useLocation } from "react-router";
import { lazyQuerySurface } from "@/api/lazy-query-surface";
import { NotFoundPage } from "./not-found";

const AdminPage = lazyQuerySurface(() =>
  import("@/features/admin/AdminPage").then(({ AdminPage }) => AdminPage),
);

export function AdminRoute() {
  return useLocation().pathname === "/admin" ? <AdminPage /> : <NotFoundPage />;
}
