import { useEffect, useId, useState } from "react";
import { createPortal } from "react-dom";
import {
  LayoutGroup,
  LazyMotion,
  MotionConfig,
  type FeatureBundle,
} from "motion/react";
import * as m from "motion/react-m";

const desktopMotion =
  "(width > 68rem) and (prefers-reduced-motion: no-preference)";

// Only the decorative underline is enhanced. Real links are never remounted.
export function HeaderMotionIndicator({
  anchor,
  activePath,
}: {
  anchor: HTMLElement;
  activePath: string;
}) {
  const scope = useId();
  const [enabled, setEnabled] = useState(
    () => window.matchMedia(desktopMotion).matches,
  );
  const [features, setFeatures] = useState<FeatureBundle | null>(null);
  useEffect(() => {
    const preference = window.matchMedia(desktopMotion);
    const update = () => setEnabled(preference.matches);
    preference.addEventListener("change", update);
    update();
    return () => preference.removeEventListener("change", update);
  }, []);
  useEffect(() => {
    if (!enabled || features) return;
    let current = true;
    void import("./header-motion-dom-layout")
      .then(({ default: bundle }) => {
        if (current) setFeatures(bundle);
      })
      .catch(() => {
        /* The immediate CSS indicator remains the fallback. */
      });
    return () => {
      current = false;
    };
  }, [enabled, features]);
  if (!enabled || !features) return null;
  return (
    <MotionConfig reducedMotion="user">
      <LazyMotion features={features} strict>
        <LayoutGroup id={`site-header-indicator-${scope}`}>
          {createPortal(
            <m.span
              key={activePath}
              aria-hidden="true"
              data-header-motion-indicator=""
              layoutId="selected"
              initial={false}
              transition={{ layout: { duration: 0.18, ease: [0.2, 0, 0, 1] } }}
            />,
            anchor,
            activePath,
          )}
        </LayoutGroup>
      </LazyMotion>
    </MotionConfig>
  );
}
