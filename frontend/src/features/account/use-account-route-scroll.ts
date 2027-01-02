import { useLayoutEffect, type RefObject } from "react";
import { useLocation, useNavigationType } from "react-router";

// No persistence or user content: scroll positions live only in this tab's
// authenticated account scope and are discarded when that scope changes.
type PositionMap = Map<string, number>;
let scope: string | undefined;
let positions: { views: PositionMap; entries: PositionMap } = {
  views: new Map(),
  entries: new Map(),
};
function remember(map: PositionMap, key: string, position: number) {
  map.delete(key);
  map.set(key, position);
  if (map.size > 80) map.delete(map.keys().next().value!);
}
const phone = () => window.matchMedia("(max-width: 640px)").matches;
const maximum = () =>
  Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
const workspaceTop = (element: HTMLElement) => {
  const header = document.querySelector<HTMLElement>(".site-header");
  return Math.max(
    0,
    window.scrollY +
      element.getBoundingClientRect().top -
      (header?.getBoundingClientRect().height ?? 0) -
      12,
  );
};
const scrollingKeys = new Set([
  "ArrowDown",
  "ArrowUp",
  "PageDown",
  "PageUp",
  "Home",
  "End",
  " ",
]);

/** Only the account work area owns this secondary navigation policy. */
export function useAccountRouteScroll({
  accountScope,
  view,
  directory,
  workRef,
  navRef,
}: {
  accountScope: string;
  view: string;
  directory: boolean;
  workRef: RefObject<HTMLDivElement | null>;
  navRef: RefObject<HTMLElement | null>;
}) {
  const { key, pathname, search } = useLocation();
  const navigation = useNavigationType();
  useLayoutEffect(() => {
    if (scope !== accountScope) {
      scope = accountScope;
      positions = { views: new Map(), entries: new Map() };
    }
    const mobileDirectory = directory && phone();
    const visible = mobileDirectory ? navRef.current : workRef.current;
    if (!visible) return;
    const page = visible.closest<HTMLElement>(".account-center");
    const viewKey = (phone() ? "mobile:" : "desktop:") + view;
    const entryKey = viewKey + ":" + key;
    const map = positions;
    const saved =
      (navigation === "POP" ? map.entries.get(entryKey) : undefined) ??
      map.views.get(viewKey);
    const target = saved ?? (directory ? 0 : workspaceTop(visible));
    let pending = true;
    let frame = 0;
    let deadline = 0;
    let resize: ResizeObserver | undefined;
    let mutation: MutationObserver | undefined;
    const initialMinSize = visible.style.minBlockSize;
    const initialAnchor = page?.style.overflowAnchor;
    const record = () => {
      if (
        !pending &&
        scope === accountScope &&
        window.location.pathname === pathname &&
        window.location.search === search
      ) {
        remember(map.views, viewKey, window.scrollY);
        remember(map.entries, entryKey, window.scrollY);
      }
    };
    const clearReservation = () => {
      visible.style.minBlockSize = initialMinSize;
      if (page) page.style.overflowAnchor = initialAnchor ?? "";
    };
    const close = (apply: boolean) => {
      if (!pending) return;
      pending = false;
      resize?.disconnect();
      mutation?.disconnect();
      window.clearTimeout(deadline);
      cancelAnimationFrame(frame);
      clearReservation();
      if (apply)
        window.scrollTo({
          top: Math.min(target, maximum()),
          behavior: "instant",
        });
      record();
    };
    const loading = () =>
      Boolean(visible.querySelector('.ui-state--loading, [aria-busy="true"]'));
    const reconcile = () => {
      if (!pending) return;
      if (!loading()) {
        close(true);
        return;
      }
      // Temporarily reserve only the missing scroll extent during a real
      // loading state. Release it as soon as natural content is rendered.
      const deficit = target - maximum();
      if (deficit > 0)
        visible.style.minBlockSize =
          Math.ceil(visible.getBoundingClientRect().height + deficit) + "px";
      window.scrollTo({
        top: Math.min(target, maximum()),
        behavior: "instant",
      });
    };
    const schedule = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(reconcile);
    };
    const userInput = (event: Event) => {
      if (event instanceof KeyboardEvent && !scrollingKeys.has(event.key))
        return;
      close(false);
    };
    if (page) page.style.overflowAnchor = "none";
    window.addEventListener("scroll", record, { passive: true });
    window.addEventListener("click", record, true);
    window.addEventListener("wheel", userInput, { passive: true });
    window.addEventListener("touchstart", userInput, { passive: true });
    window.addEventListener("pointerdown", userInput, { passive: true });
    window.addEventListener("keydown", userInput);
    // An account-local adjustment runs after the root router's restoration,
    // before the next paint. Other routes retain normal router behavior.
    schedule();
    if (typeof ResizeObserver !== "undefined") {
      resize = new ResizeObserver(schedule);
      resize.observe(visible);
    }
    mutation = new MutationObserver(schedule);
    mutation.observe(visible, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ["aria-busy", "class"],
    });
    deadline = window.setTimeout(() => close(true), 10000);
    return () => {
      // Never read a clamped scroll value during a route's DOM replacement.
      resize?.disconnect();
      mutation?.disconnect();
      cancelAnimationFrame(frame);
      window.clearTimeout(deadline);
      clearReservation();
      window.removeEventListener("scroll", record);
      window.removeEventListener("click", record, true);
      window.removeEventListener("wheel", userInput);
      window.removeEventListener("touchstart", userInput);
      window.removeEventListener("pointerdown", userInput);
      window.removeEventListener("keydown", userInput);
    };
  }, [
    accountScope,
    view,
    directory,
    workRef,
    navRef,
    key,
    navigation,
    pathname,
    search,
  ]);
}
