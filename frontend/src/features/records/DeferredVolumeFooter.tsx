import { lazy, Suspense, useEffect, useRef, useState } from "react";
import type { LegacyGrade } from "@/app/legacy-routing";

const VolumeFooter = lazy(() =>
  import("./VolumeFooter").then(({ VolumeFooter }) => ({
    default: VolumeFooter,
  })),
);

// Keep the back cover out of the reading-route's startup request graph.
// It loads before the reader reaches the end (including keyboard focus).
export default function DeferredVolumeFooter({
  grade,
}: {
  grade: LegacyGrade | undefined;
}) {
  const ref = useRef<HTMLElement>(null);
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    if (!ref.current || visible) return;
    if (!("IntersectionObserver" in window)) {
      setVisible(true);
      return;
    }
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry?.isIntersecting) setVisible(true);
      },
      { rootMargin: "800px 0px" },
    );
    observer.observe(ref.current);
    return () => observer.disconnect();
  }, [visible]);

  const placeholder = (
    <div className="volume-footer-placeholder" aria-hidden="true" />
  );
  return (
    <section
      ref={ref}
      aria-label="卷末"
      tabIndex={-1}
      onFocus={() => setVisible(true)}
    >
      {visible ? (
        <Suspense fallback={placeholder}>
          <VolumeFooter grade={grade} />
        </Suspense>
      ) : (
        placeholder
      )}
    </section>
  );
}
