import { Button } from "@/components/ui/button";
import { CheckCircle2, Fingerprint, KeyRound } from "lucide-react";
import "./security-method-choices.css";

type Method = "passkey" | "password";
const choices = {
  passkey: {
    title: "通行密钥",
    action: "用通行密钥",
    description: "通过设备上的安全验证确认身份。",
    icon: Fingerprint,
  },
  password: {
    title: "账户密码",
    action: "改用密码",
    description: "输入此账户的当前密码。",
    icon: KeyRound,
  },
} as const;

/** The server challenge, not the UI, determines which methods are available. */
export function SecurityMethodChoices({
  methods,
  selected,
  disabled,
  onSelect,
}: {
  methods: readonly string[];
  selected: Method | null;
  disabled: boolean;
  onSelect: (method: Method) => void;
}) {
  const available = (["passkey", "password"] as const).filter((method) =>
    methods.includes(method),
  );
  if (!available.length) return null;
  return (
    <div
      className="security-method-choices"
      role="group"
      aria-label="选择身份确认方式"
    >
      {available.map((method) => {
        const entry = choices[method],
          Icon = entry.icon,
          active = selected === method;
        return (
          <Button
            variant="unstyled"
            className="security-method-choice"
            type="button"
            key={method}
            aria-label={`${entry.title}（${entry.action}）`}
            aria-pressed={active}
            disabled={disabled}
            onClick={() => onSelect(method)}
          >
            <Icon
              className="security-method-icon"
              size={21}
              strokeWidth={1.65}
              aria-hidden="true"
            />
            <span className="security-method-content">
              <strong>{entry.title}</strong>
              <span>{entry.description}</span>
            </span>
            {active ? (
              <CheckCircle2
                size={19}
                strokeWidth={1.7}
                className="security-method-selected"
                aria-hidden="true"
              />
            ) : (
              <span className="security-method-indicator" aria-hidden="true" />
            )}
          </Button>
        );
      })}
    </div>
  );
}
