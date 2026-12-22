import { Link } from "react-router";
import { useArchiveHref } from "./records-navigation";
import { PersonCardContent } from "@/components/shared/PersonCardContent";
import type { ArchivePerson } from "./archive-people-data";

export function personDescription(person: ArchivePerson) {
  return person.desc || person.description || "";
}

export function PersonCard({ person, directory = false }: { person: ArchivePerson; directory?: boolean }) {
  const href = useArchiveHref();
  return (
    <Link
      className={directory ? "people-directory-card" : "archive-person-card"}
      to={href((previous) => ({ ...previous, readingPerson: person.name }))}
      preventScrollReset
      state={{ archivePersonEntry: person.id }}
    >
      <PersonCardContent person={person} directory={directory} />
    </Link>
  );
}
