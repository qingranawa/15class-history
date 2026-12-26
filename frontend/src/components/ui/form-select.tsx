import {
  Children,
  isValidElement,
  useEffect,
  useRef,
  useState,
  type ComponentProps,
  type ReactNode,
} from "react";
import {
  Select as Root,
  SelectTrigger,
  SelectValue,
  SelectContent,
  SelectItem,
} from "./select";

type OptionProps = {
  value?: string | number;
  disabled?: boolean;
  children?: ReactNode;
};
type SelectProps = Omit<
  ComponentProps<"select">,
  "onChange" | "size" | "multiple" | "value" | "defaultValue"
> & {
  value?: string | number;
  defaultValue?: string | number;
  onChange?: (event: { currentTarget: { value: string } }) => void;
  preserveMovedFocus?: boolean;
};

const empty = "__empty_option__";
function optionsFrom(
  children: ReactNode,
): { value: string; label: ReactNode; disabled?: boolean | undefined }[] {
  return Children.toArray(children).flatMap((child) => {
    if (!isValidElement<OptionProps>(child)) return [];
    if (child.type === "option")
      return [
        {
          value: String(child.props.value ?? child.props.children ?? ""),
          label: child.props.children,
          disabled: child.props.disabled,
        },
      ];
    return optionsFrom(child.props.children);
  });
}

/** 保留表单字段和值的语义，所有选择器共享 Radix 的键盘与弹层行为。 */
export function FormSelect({
  name,
  value,
  defaultValue,
  onChange,
  disabled,
  required,
  children,
  className,
  preserveMovedFocus = false,
  ...props
}: SelectProps) {
  const options = optionsFrom(children);
  const initial = String(defaultValue ?? options[0]?.value ?? "");
  const [local, setLocal] = useState(initial);
  const hidden = useRef<HTMLInputElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const form = hidden.current?.form;
    if (!form) return;
    const reset = () => setLocal(initial);
    form.addEventListener("reset", reset);
    return () => form.removeEventListener("reset", reset);
  }, [initial]);
  const selected = value === undefined ? local : String(value);
  return (
    <>
      {name && (
        <input
          ref={hidden}
          type="hidden"
          name={name}
          value={selected}
          disabled={disabled}
        />
      )}
      <Root
        value={selected || empty}
        disabled={disabled}
        required={required}
        onValueChange={(next) => {
          const nextValue = next === empty ? "" : next;
          if (value === undefined) setLocal(nextValue);
          onChange?.({ currentTarget: { value: nextValue } });
          trigger.current?.dispatchEvent(
            new Event("form-select-change", { bubbles: true }),
          );
        }}
      >
        <SelectTrigger
          ref={trigger}
          className={className}
          id={props.id}
          aria-label={props["aria-label"]}
          aria-labelledby={props["aria-labelledby"]}
        >
          <SelectValue placeholder="请选择" />
        </SelectTrigger>
        <SelectContent
          align="start"
          onCloseAutoFocus={(event) => {
            // Radix restores focus on a deferred unmount callback. Keep a
            // newer, intentional focus in this form rather than stealing it.
            const active = document.activeElement;
            if (
              preserveMovedFocus &&
              active instanceof HTMLElement &&
              active !== trigger.current &&
              trigger.current?.closest("form")?.contains(active)
            )
              event.preventDefault();
          }}
        >
          {options.map((option) => (
            <SelectItem
              key={option.value}
              value={option.value || empty}
              disabled={option.disabled}
            >
              {option.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Root>
    </>
  );
}
