import { lazyQuerySurface } from "@/api/lazy-query-surface";

const AccountPage = lazyQuerySurface(() =>
  import("@/features/account/AccountPage").then(
    ({ AccountPage }) => AccountPage,
  ),
);

export function AccountRoute() {
  return <AccountPage />;
}
