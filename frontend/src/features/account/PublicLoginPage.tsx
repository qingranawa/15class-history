import { Breadcrumb } from "@/components/shared/Breadcrumb";
import { LoginPage } from "./LoginPage";

export default function PublicLoginPage() {
  return (
    <LoginPage
      renderNavigation={(registration) => (
        <Breadcrumb current={registration ? "注册账户" : "登录账户"} />
      )}
    />
  );
}
