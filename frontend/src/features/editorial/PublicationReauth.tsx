import RecentAuthenticationForm, {
  type ReauthProps,
} from "@/features/account/security/RecentAuthenticationForm";
import { useEditor } from "./lifecycle";
export default function PublicationReauth(props: ReauthProps) {
  const { read } = useEditor();
  const { purpose } = props;
  return (
    <RecentAuthenticationForm
      {...props}
      read={read}
      label={
        purpose === "publication"
          ? "正式发布身份确认"
          : purpose === "permission_change"
            ? "普通角色恢复身份确认"
            : "正式史事删除身份确认"
      }
      description={
        purpose === "publication"
          ? "请通过服务端提供的认证方式确认本次正式发布身份。确认本身不会发布史事。"
          : purpose === "permission_change"
            ? "请通过服务端提供的认证方式确认本次普通角色恢复。确认本身不会修改角色。"
            : "请通过服务端提供的认证方式确认本次已批准的正式史事删除。身份确认不会删除史事或代替独立审批。"
      }
      failureNotice={
        purpose === "publication"
          ? "身份确认未完成。原发布表单保留，请重新发起确认。"
          : purpose === "permission_change"
            ? "身份确认未完成。原角色选择保留，请重新发起确认。"
            : "身份确认未完成。原删除决定保留，请重新发起确认。"
      }
    />
  );
}
