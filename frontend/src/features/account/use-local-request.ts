import { useEffect, useRef } from "react";

// Keep only a cancellation controller, never form values or response bodies.
export function useLocalRequest() {
  const operation = useRef<AbortController | null>(null);
  useEffect(() => () => { operation.current?.abort(); }, []);
  function begin() {
    if (operation.current) return null;
    const controller = new AbortController();
    operation.current = controller;
    return controller;
  }
  function end(controller: AbortController) {
    if (operation.current === controller) operation.current = null;
  }
  return { begin, end };
}
