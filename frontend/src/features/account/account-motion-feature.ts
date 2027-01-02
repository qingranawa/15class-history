import { animate } from "motion/mini";

// Enhance only the current visible panel; never keep an outgoing view alive.
export function animateAccountPanel(
  element: HTMLElement | null,
  returning: boolean,
) {
  if (!element) return;
  const preference = window.matchMedia(
    "(max-width: 640px) and (prefers-reduced-motion: no-preference)",
  );
  if (!preference.matches) return;
  element.setAttribute("data-account-motion-enhanced", "");
  try {
    return animateVisiblePanel(element, returning, preference);
  } catch {
    element.removeAttribute("data-account-motion-enhanced");
  }
}
function animateVisiblePanel(
  element: HTMLElement,
  returning: boolean,
  preference: MediaQueryList,
) {
  const { opacity, transform } = element.style;
  const animation = animate(
    element,
    {
      opacity: [0.55, 1],
      transform: [`translateX(${returning ? -9 : 9}px)`, "none"],
    },
    { duration: 0.18, ease: "easeOut" },
  );
  let active = true;
  const finish = () => {
    if (!active) return;
    active = false;
    animation.cancel();
    element.style.opacity = opacity;
    element.style.transform = transform;
    preference.removeEventListener("change", finish);
    element.removeEventListener("pointerdown", finish);
    element.removeEventListener("keydown", finish);
    element.removeEventListener("focusin", onFocus);
  };
  const onFocus = (event: FocusEvent) => {
    if (event.target !== element) finish();
  };
  preference.addEventListener("change", finish);
  element.addEventListener("pointerdown", finish);
  element.addEventListener("keydown", finish);
  element.addEventListener("focusin", onFocus);
  void animation.finished.then(finish, finish);
  return finish;
}
