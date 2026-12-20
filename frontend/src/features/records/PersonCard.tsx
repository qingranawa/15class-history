import { Link } from "@tanstack/react-router";
import { PersonCardContent } from "@/components/shared/PersonCardContent";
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
      <PersonCardContent person={person} directory={directory} />
    </Link>
  );
}
