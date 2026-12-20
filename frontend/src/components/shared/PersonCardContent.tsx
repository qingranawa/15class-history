export type PersonCardData = {
  name: string;
  nicknames?: string[] | undefined;
  gender?: string | null | undefined;
  firstAge?: string | number | null | undefined;
  first_age?: string | number | null | undefined;
  traits?: string | null | undefined;
  desc?: string | null | undefined;
  description?: string | null | undefined;
};

/** 公开档案与管理列表共用人物的名称、身份和正文层级。 */
export function PersonCardContent({
  person,
  management = false,
  directory = false,
}: {
  person: PersonCardData;
  management?: boolean;
  directory?: boolean;
}) {
  const description = person.desc || person.description || "";
  const age = person.firstAge ?? person.first_age;
  const metadata = [
    person.gender,
    age === undefined || age === null || age === "" ? null : `初龄 ${age}`,
  ]
    .filter(Boolean)
    .join(" · ");
  return (
    <>
      <strong>{person.name}</strong>
      {!!person.nicknames?.length && (
        <span className="archive-aliases">{person.nicknames.join(" · ")}</span>
      )}
      {management && metadata && (
        <span className="archive-aliases">{metadata}</span>
      )}
      {management && person.traits && (
        <span className="archive-aliases">{person.traits}</span>
      )}
      {management && description.length > 160 ? (
        <details className="person-card-description">
          <summary>
            {description.slice(0, 160)}… <span>展开全文</span>
          </summary>
          <p>{description}</p>
        </details>
      ) : description ? (
        <span
          className={
            management
              ? "person-card-description"
              : directory
                ? "people-directory-card__bio"
                : "archive-person-bio"
          }
        >
          {description}
        </span>
      ) : management ? (
        <span className="archive-aliases">暂无人物简介</span>
      ) : null}
    </>
  );
}
