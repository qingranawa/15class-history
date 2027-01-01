import RecentAuthenticationForm, {
  type ReauthProps,
} from "@/features/account/security/RecentAuthenticationForm";
import { useEditor } from "./lifecycle";
export default function PublicationReauth(props: ReauthProps) {
  const { read } = useEditor();
  const [label, action, effect, retained] =
    props.purpose === "publication"
      ? ["正式发布", "本次正式发布身份", "发布史事", "原发布表单"]
      : props.purpose === "permission_change"
        ? ["普通角色恢复", "本次普通角色恢复", "修改角色", "原角色选择"]
        : [
            "正式史事删除",
            "本次已批准的正式史事删除",
            "删除史事或代替独立审批",
            "原删除决定",
          ];
  return (
    <RecentAuthenticationForm
      {...props}
      read={read}
      label={`${label}身份确认`}
      description={`请通过服务端提供的认证方式确认${action}。确认本身不会${effect}。`}
      failureNotice={`身份确认未完成。${retained}保留，请重新发起确认。`}
    />
  );
}
