import type { HTMLAttributes, ReactNode } from "react";
import { HomeReturnLink } from "@/components/shared/HomeReturnLink";

import "./information.css";

type SurfaceProps = HTMLAttributes<HTMLElement> & {
  as?: "article" | "section" | "div" | "ol";
};

/** Shared information-page surface, extracted from the existing guide panel. */
export function InformationSurface({
  as: Element = "section",
  className = "",
  ...props
}: SurfaceProps) {
  return <Element className={`information-surface ${className}`} {...props} />;
}

export function InformationLayout({
  page,
  children,
}: {
  page: "guide" | "contribute" | "joinus" | "mcp";
  children: ReactNode;
}) {
  const isRecruitment = page === "joinus";
  const isEditorial =
    page === "guide" || page === "contribute" || page === "mcp";
  return (
    <section
      className={
        isRecruitment
          ? "archive-information-layout archive-information-layout--recruitment editorial-page-grid"
          : isEditorial
            ? "archive-information-layout archive-information archive-information--editorial"
            : "archive-information-layout archive-information"
      }
    >
      {!isRecruitment && <HomeReturnLink className="information-home-link" />}
      {isRecruitment ? (
        <article className="join-recruitment" aria-label="加入我们">
          {children}
        </article>
      ) : isEditorial ? (
        <article className="editorial-info">{children}</article>
      ) : (
        <InformationSurface
          as="article"
          className="archive-information__content"
        >
          {children}
        </InformationSurface>
      )}
    </section>
  );
}
