
import { Button } from "@/components/ui/button";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type PropsWithChildren,
} from "react";

export type ToastVariant = "default" | "success" | "error";

export type ToastOptions = {
  title: string;
  description?: string;
  variant?: ToastVariant;
  durationMs?: number;
};

type ToastItem = ToastOptions & {
  id: number;
  variant: ToastVariant;
};

type ToastContextValue = {
  showToast: (options: ToastOptions) => number;
  dismissToast: (id: number) => void;
};

const ToastContext = createContext<ToastContextValue | null>(null);
const DEFAULT_DURATION_MS = 5000;
let toastStylesPromise: Promise<void> | null = null;

function loadToastStyles(): Promise<void> {
  toastStylesPromise ??= import("@/styles/toast.css").then(() => undefined);
  return toastStylesPromise;
}

function Toaster({
  items,
  onDismiss,
}: {
  items: ToastItem[];
  onDismiss: (id: number) => void;
}) {
  if (items.length === 0) return null;

  return (
    <ol className="toast-viewport" aria-label="通知" role="region">
      {items.map((item) => (
        <li
          key={item.id}
          className={`toast-card toast-card--${item.variant}`}
          role={item.variant === "error" ? "alert" : "status"}
        >
          <div className="toast-card__message">
            <p className="toast-card__title">{item.title}</p>
            {item.description && <p>{item.description}</p>}
          </div>
          <Button variant="unstyled"
            aria-label={`关闭通知：${item.title}`}
            className="toast-card__dismiss"
            type="button"
            onClick={() => onDismiss(item.id)}
          >
            关闭
          </Button>
        </li>
      ))}
    </ol>
  );
}

export function ToastProvider({ children }: PropsWithChildren) {
  const [items, setItems] = useState<ToastItem[]>([]);
  const nextId = useRef(0);
  const timers = useRef(new Map<number, number>());
  const pendingIds = useRef(new Set<number>());

  const dismissToast = useCallback((id: number) => {
    pendingIds.current.delete(id);
    const timer = timers.current.get(id);
    if (timer !== undefined) {
      window.clearTimeout(timer);
      timers.current.delete(id);
    }
    setItems((current) => current.filter((item) => item.id !== id));
  }, []);

  const showToast = useCallback(
    (options: ToastOptions) => {
      const id = ++nextId.current;
      const item: ToastItem = {
        ...options,
        id,
        variant: options.variant ?? "default",
      };
      pendingIds.current.add(id);
      void loadToastStyles()
        .catch(() => undefined)
        .then(() => {
          if (!pendingIds.current.delete(id)) return;
          setItems((current) => [...current, item]);

          const durationMs = options.durationMs ?? DEFAULT_DURATION_MS;
          if (durationMs > 0) {
            timers.current.set(
              id,
              window.setTimeout(() => dismissToast(id), durationMs),
            );
          }
        });
      return id;
    },
    [dismissToast],
  );

  useEffect(
    () => () => {
      for (const timer of timers.current.values()) window.clearTimeout(timer);
      timers.current.clear();
      pendingIds.current.clear();
    },
    [],
  );

  return (
    <ToastContext.Provider value={{ showToast, dismissToast }}>
      {children}
      <Toaster items={items} onDismiss={dismissToast} />
    </ToastContext.Provider>
  );
}

export function useToast(): ToastContextValue {
  const toast = useContext(ToastContext);
  if (!toast) throw new Error("useToast must be used inside ToastProvider");
  return toast;
}
