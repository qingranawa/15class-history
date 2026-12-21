import * as SelectPrimitive from "@radix-ui/react-select";
import { Check, ChevronDown, ChevronUp } from "lucide-react";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
  type ComponentProps,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";
import clsx from "clsx";
import { SelectPortalContext } from "./select-portal";
import "@/styles/select.css";

type SelectRootProps = ComponentProps<typeof SelectPrimitive.Root>;
type SelectOpenContextValue = { open: boolean; setOpen: (open: boolean) => void };
const SelectOpenContext = createContext<SelectOpenContextValue | null>(null);

export function Select({
  open,
  defaultOpen = false,
  onOpenChange,
  ...props
}: SelectRootProps) {
  const [internalOpen, setInternalOpen] = useState(defaultOpen);
  const isControlled = open !== undefined;
  const currentOpen = isControlled ? open : internalOpen;
  const setOpen = useCallback((next: boolean) => {
    if (!isControlled) setInternalOpen(next);
    onOpenChange?.(next);
  }, [isControlled, onOpenChange]);

  // Select's modal content blocks pointer targets outside the popover. Listen
  // in the capture phase so a real outside tap still dismisses it, including
  // when the browser retargets that tap to the document element.
  useEffect(() => {
    if (!currentOpen) return;
    const closeOutside = (event: PointerEvent) => {
      const target = event.target;
      if (!(target instanceof Element)) {
        setOpen(false);
        return;
      }
      if (target.closest(".ui-select__content")) return;
      const trigger = target.closest(".ui-select__trigger");
      if (trigger && trigger === document.querySelector(".ui-select__trigger[aria-expanded='true']")) return;
      setOpen(false);
    };
    document.addEventListener("pointerdown", closeOutside, true);
    return () => document.removeEventListener("pointerdown", closeOutside, true);
  }, [currentOpen, setOpen]);

  return (
    <SelectOpenContext.Provider value={{ open: currentOpen, setOpen }}>
      <SelectPrimitive.Root
        {...props}
        open={currentOpen}
        onOpenChange={setOpen}
      />
    </SelectOpenContext.Provider>
  );
}

export function SelectTrigger({
  className,
  children,
  onClick,
  onPointerDown,
  style,
  ...props
}: ComponentProps<typeof SelectPrimitive.Trigger>) {
  const openContext = useContext(SelectOpenContext);
  const suppressOpenClick = useRef(false);
  const suppressOpenClickTimer = useRef<number | undefined>(undefined);
  const handlePointerDown = (event: ReactPointerEvent<HTMLButtonElement>) => {
    onPointerDown?.(event);
    if (event.defaultPrevented) return;
    if (!openContext?.open) {
      // A touch-close may not produce a compatibility click. Clear that
      // one-shot guard when a later pointer sequence starts opening again.
      suppressOpenClick.current = false;
      window.clearTimeout(suppressOpenClickTimer.current);
      return;
    }
    // Radix's trigger always requests open=true on pointer down. When the
    // menu is already open, turn this same trigger into its close control.
    event.preventDefault();
    suppressOpenClick.current = true;
    window.clearTimeout(suppressOpenClickTimer.current);
    suppressOpenClickTimer.current = window.setTimeout(() => {
      suppressOpenClick.current = false;
    }, 400);
    openContext.setOpen(false);
  };
  const handleClick = (event: ReactMouseEvent<HTMLButtonElement>) => {
    onClick?.(event);
    if (!suppressOpenClick.current) return;
    suppressOpenClick.current = false;
    window.clearTimeout(suppressOpenClickTimer.current);
    event.preventDefault();
  };

  useEffect(() => () => window.clearTimeout(suppressOpenClickTimer.current), []);

  return (
    <SelectPrimitive.Trigger
      className={clsx("ui-select__trigger", className)}
      style={style}
      onClick={handleClick}
      onPointerDown={handlePointerDown}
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
