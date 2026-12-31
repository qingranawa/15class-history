import type { ReactNode } from "react";
import { Breadcrumb } from "@/components/shared/Breadcrumb";
import "./editorial-hero.css";

type EditorialHeroProps = {
  variant: "join" | "rights";
  kicker: string;
  title: ReactNode;
  titleLabel?: string;
  subtitle?: ReactNode;
  lead: ReactNode;
  actions: ReactNode;
  mark: string;
};

/** Common editorial frontispiece; each service owns its original content and actions. */
export function EditorialHero({
  variant,
  kicker,
  title,
  titleLabel,
  subtitle,
  lead,
  actions,
  mark,
}: EditorialHeroProps) {
  const join = variant === "join";
  return (
    <header
      className={`editorial-hero ${join ? "join-hero" : "rights-hero editorial-hero--full"}`}
    >
      <Breadcrumb
        current={join ? "加入我们" : "权利保障"}
        className={`editorial-hero__back ${join ? "join-hero__back" : "rights-hero-back"}`}
      />
      <div
        className={`editorial-hero__content ${join ? "join-hero__content" : "rights-hero-content"}`}
      >
        <p
          className={`editorial-hero__kicker ${join ? "join-kicker" : "rights-kicker"}`}
        >
          {kicker}
        </p>
        <h1 aria-label={titleLabel}>{title}</h1>
        {subtitle && <p className="rights-hero-motto">{subtitle}</p>}
        <p
          className={`editorial-hero__lead ${join ? "join-hero__lead" : "rights-lead"}`}
        >
          {lead}
        </p>
        <div
          className={`editorial-hero__actions ${join ? "join-actions" : "rights-actions"}`}
        >
          {actions}
        </div>
      </div>
      <div
        className={`editorial-hero__mark ${join ? "join-hero__mark" : "rights-hero-mark"}`}
        aria-hidden="true"
      >
        {mark}
      </div>
    </header>
  );
}
