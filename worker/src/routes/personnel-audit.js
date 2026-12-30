// The audit basis describes the authorization branch actually taken by the
// server; it is not a fabricated committee decision or legal approval number.
export function personnelChangeDetails(
  actor,
  target,
  field,
  before,
  after,
  revision,
) {
  const rule =
    actor.id === target.id && field === "access_level"
      ? "self_downgrade"
      : actor.role === "Chairperson"
        ? "chairperson_management"
        : actor.role === "ExecutiveDeputyChair"
          ? "executive_deputy_without_chair"
          : "lower_tier_management";
  return JSON.stringify({
    schema: "personnel-change/v1",
    field,
    before,
    after,
    basis: { rule, revision },
  });
}
