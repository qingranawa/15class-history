import type { HTMLAttributes, ReactNode } from "react";
import { Breadcrumb } from "@/components/shared/Breadcrumb";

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
      {!isRecruitment && (
        <Breadcrumb
          current={
            {
              guide: "使用指南",
              contribute: "投稿指南",
              mcp: "Agent MCP 接入",
            }[page as "guide" | "contribute" | "mcp"]
          }
          className="information-home-link"
        />
      )}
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
