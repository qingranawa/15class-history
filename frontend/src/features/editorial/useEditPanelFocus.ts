import { useEffect, useRef, useState } from "react";

/** On an explicit edit request, reveal the separate editor rather than leaving focus in a long list. */
export function useEditPanelFocus<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [request, setRequest] = useState(0);
  useEffect(() => {
    if (!request || !ref.current) return;
    ref.current.focus({ preventScroll: true });
    ref.current.scrollIntoView({
      block: "center",
      inline: "nearest",
      behavior: "auto",
    });
  }, [request]);
  return { ref, reveal: () => setRequest((count) => count + 1) };
}
