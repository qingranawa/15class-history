import { useState, type ComponentProps } from "react";
import { Eye, EyeOff } from "lucide-react";
import { Input } from "./controls";
import { Button } from "./button";

export function PasswordInput(
  props: Omit<ComponentProps<typeof Input>, "type">,
) {
  const [visible, setVisible] = useState(false);
  return (
    <span className="password-input">
      <Input {...props} type={visible ? "text" : "password"} />
      <Button
        type="button"
        variant="ghost"
        size="icon"
        aria-label={visible ? "隐藏密码" : "显示密码"}
        aria-pressed={visible}
        onClick={(event) => {
          event.preventDefault();
          setVisible((current) => !current);
        }}
      >
        {visible ? <EyeOff size={18} /> : <Eye size={18} />}
      </Button>
    </span>
  );
}
