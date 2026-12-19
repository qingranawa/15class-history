import * as SelectPrimitive from "@radix-ui/react-select";
import { Check, ChevronDown, ChevronUp } from "lucide-react";
import { useContext, useId, type ComponentProps } from "react";
import clsx from "clsx";
import { SelectPortalContext } from "./select-portal";
import "@/styles/select.css";

export const Select = SelectPrimitive.Root;

export function SelectTrigger({
  className,
  children,
  ...props
}: ComponentProps<typeof SelectPrimitive.Trigger>) {
  return (
    <SelectPrimitive.Trigger
      className={clsx("ui-select__trigger", className)}
      {...props}
    >
      {children}
      <SelectPrimitive.Icon aria-hidden="true" className="ui-select__icon">
        <ChevronDown size={16} />
      </SelectPrimitive.Icon>
    </SelectPrimitive.Trigger>
  );
}

export const SelectValue = SelectPrimitive.Value;

export function SelectContent({
  className,
  children,
  ...props
}: ComponentProps<typeof SelectPrimitive.Content>) {
  const container = useContext(SelectPortalContext);
  return (
    <SelectPrimitive.Portal container={container ?? undefined}>
      <SelectPrimitive.Content
        className={clsx("ui-select__content", className)}
        position="popper"
        sideOffset={6}
        {...props}
      >
        <SelectPrimitive.ScrollUpButton
          className="ui-select__scroll-button"
          aria-hidden="true"
        >
          <ChevronUp size={16} />
        </SelectPrimitive.ScrollUpButton>
        <SelectPrimitive.Viewport className="ui-select__viewport">
          {children}
        </SelectPrimitive.Viewport>
        <SelectPrimitive.ScrollDownButton
          className="ui-select__scroll-button"
          aria-hidden="true"
        >
          <ChevronDown size={16} />
        </SelectPrimitive.ScrollDownButton>
      </SelectPrimitive.Content>
    </SelectPrimitive.Portal>
  );
}

/** 供表单与筛选器复用，空值映射由组件处理，表单仍提交原始值。 */
export function FieldSelect({
  label,
  name,
  value,
  options,
  onChange,
  disabled,
  className,
}: {
  label: string;
  name?: string;
  value: string;
  options: readonly (readonly [string, string])[];
  onChange: (value: string) => void;
  disabled?: boolean;
  className?: string;
}) {
  const id = useId();
  const emptyValue = "__empty__";
  return (
    <>
      {name && <input type="hidden" name={name} value={value} />}
      <Select
        value={value || emptyValue}
        onValueChange={(next) => onChange(next === emptyValue ? "" : next)}
        disabled={disabled}
      >
        <SelectTrigger id={id} aria-label={label} className={className}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent align="start">
          {options.map(([key, text]) => (
            <SelectItem key={key} value={key || emptyValue}>
              {text}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </>
  );
}

export const SelectGroup = SelectPrimitive.Group;
export const SelectLabel = SelectPrimitive.Label;
export const SelectSeparator = SelectPrimitive.Separator;

export function SelectItem({
  className,
  children,
  ...props
}: ComponentProps<typeof SelectPrimitive.Item>) {
  return (
    <SelectPrimitive.Item
      className={clsx("ui-select__item", className)}
      data-value={props.value}
      {...props}
    >
      <SelectPrimitive.ItemText>{children}</SelectPrimitive.ItemText>
      <SelectPrimitive.ItemIndicator className="ui-select__item-indicator">
        <Check size={16} aria-hidden="true" />
      </SelectPrimitive.ItemIndicator>
    </SelectPrimitive.Item>
  );
}
