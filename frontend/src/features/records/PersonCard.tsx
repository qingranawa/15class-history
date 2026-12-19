import { Link } from "@tanstack/react-router";
import type { ArchivePerson } from "./archive-people-data";

export function personDescription(person: ArchivePerson) {
  return person.desc || person.description || "";
}

export function PersonCard({ person, directory = false }: { person: ArchivePerson; directory?: boolean }) {
  return (
    <Link
      className={directory ? "people-directory-card" : "archive-person-card"}
      to="/" preload={false} resetScroll={false}
      state={{ archivePersonEntry: person.id }}
      search={(previous) => ({ ...previous, readingPerson: person.name })}
    >
      <strong>{person.name}</strong>
      {!!person.nicknames?.length && (
        <span className="archive-aliases">
          {!directory && <span aria-hidden="true">🏷️ </span>}
          {person.nicknames.join(" · ")}
        </span>
      )}
      {personDescription(person) && <span className={directory ? "people-directory-card__bio" : "archive-person-bio"}>{personDescription(person)}</span>}
    </Link>
  );
}
