import { createContext, forwardRef, useContext, useId, type ComponentProps, type ReactNode } from "react";
import { Button } from "./button";
import "@/styles/tabs.css";

type TabsContextValue = {
  value: string;
  onValueChange: (value: string) => void;
  id: string;
  ariaLabel: string;
};

const TabsContext = createContext<TabsContextValue | null>(null);

function useTabsContext() {
  const context = useContext(TabsContext);
  if (!context) throw new Error("Tabs parts must be nested inside Tabs");
  return context;
}

function getId(base: string, kind: "tab" | "panel", value: string) {
  return `${base}-${kind}-${encodeURIComponent(value)}`;
}

export function Tabs({
  value,
  onValueChange,
  children,
  ariaLabel,
}: {
  value: string;
  onValueChange: (value: string) => void;
  children: ReactNode;
  ariaLabel: string;
}) {
  const id = useId();
  return (
    <TabsContext.Provider value={{ value, onValueChange, id, ariaLabel }}>
      <div className="ui-tabs">{children}</div>
    </TabsContext.Provider>
  );
}

export const TabsList = forwardRef<HTMLDivElement, { children: ReactNode; className?: string }>(function TabsList({ children, className = "" }, ref) {
  const { value, onValueChange, ariaLabel } = useTabsContext();
  return (
    <div
      className={`ui-tabs-list ${className}`.trim()}
      ref={ref}
      role="tablist"
      aria-label={ariaLabel}
      aria-orientation="horizontal"
      onKeyDown={(event) => {
        if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
        const triggers = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="tab"]:not(:disabled)')];
        if (!triggers.length) return;
        const current = triggers.findIndex((trigger) => trigger.getAttribute("aria-selected") === "true");
        const direction = getComputedStyle(event.currentTarget).direction === "rtl" ? -1 : 1;
        const next = event.key === "Home" ? 0
          : event.key === "End" ? triggers.length - 1
            : (current + (event.key === "ArrowRight" ? direction : -direction) + triggers.length) % triggers.length;
        event.preventDefault();
        triggers[next]?.focus();
        const nextValue = triggers[next]?.dataset.value;
        if (nextValue) onValueChange(nextValue);
      }}
      data-value={value}
    >
      {children}
    </div>
  );
});

export function TabsTrigger({
  value,
  children,
  className = "",
  ...props
}: Omit<ComponentProps<typeof Button>, "value"> & { value: string }) {
  const context = useTabsContext();
  const selected = context.value === value;
  return (
    <Button
      {...props}
      type="button"
      variant="unstyled"
      role="tab"
      id={getId(context.id, "tab", value)}
      aria-controls={getId(context.id, "panel", value)}
      aria-selected={selected}
      tabIndex={selected ? 0 : -1}
      data-value={value}
      data-state={selected ? "active" : "inactive"}
      className={`ui-tabs-trigger ${className}`.trim()}
      onClick={(event) => {
        props.onClick?.(event);
        if (!event.defaultPrevented) context.onValueChange(value);
      }}
    >
      {children}
    </Button>
  );
}

export const TabsContent = forwardRef<HTMLDivElement, { value: string; children: ReactNode; className?: string }>(function TabsContent({ value, children, className = "" }, ref) {
  const context = useTabsContext();
  const selected = context.value === value;
  return (
    <div
      id={getId(context.id, "panel", value)}
      ref={ref}
      role="tabpanel"
      aria-labelledby={getId(context.id, "tab", value)}
      hidden={!selected}
      tabIndex={0}
      className={`ui-tabs-content ${className}`.trim()}
    >
      {children}
    </div>
  );
});
