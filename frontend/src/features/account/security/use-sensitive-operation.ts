import { useLayoutEffect, useRef, useState } from "react";
import {
  createSensitiveOperation,
  type SensitiveState,
} from "./sensitive-operation";

export function useSensitiveOperation(scope: string | null) {
  const [state, setState] = useState<SensitiveState>({
    phase: "idle",
    pending: null,
    error: null,
  });
  const operation = useRef<ReturnType<typeof createSensitiveOperation> | null>(
    null,
  );
  if (!operation.current)
    operation.current = createSensitiveOperation(setState);
  const current = operation.current;
  const scopeRef = useRef(scope);
  useLayoutEffect(() => {
    if (scopeRef.current !== scope) {
      scopeRef.current = scope;
      current.cancel();
    }
    return () => current.cancel();
  }, [scope, current]);
  return {
    ...state,
    begin: async (intent: Parameters<typeof current.begin>[0]) => {
      if (scope !== null && scopeRef.current === scope)
        await current.begin(intent);
    },
    confirm: async () => {
      if (scope !== null && scopeRef.current === scope) await current.confirm();
    },
    cancel: current.cancel,
  };
}
