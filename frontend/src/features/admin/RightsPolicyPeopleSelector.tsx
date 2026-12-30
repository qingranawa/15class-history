import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Checkbox, Input } from "@/components/ui/controls";
import { roleLabel } from "@/session/staff-roles";
import type { HandlerOption } from "./rights-admin-data";
function personLabel(person: HandlerOption) {
  return `${person.username} · ${roleLabel(person.role)}`;
}
/** Policy configuration uses only server-projected eligible staff, never roster
 * information or user-entered internal identifiers. */
export function PolicyPeopleSelector({
  label,
  items,
  value,
  change,
}: {
  label: string;
  items: HandlerOption[];
  value: number[];
  change: (value: number[]) => void;
}) {
  const [filter, setFilter] = useState("");
  const options = items.filter((person) =>
    personLabel(person)
      .toLocaleLowerCase()
      .includes(filter.trim().toLocaleLowerCase()),
  );
  const missing = value.filter(
    (id) => !items.some((person) => person.id === id),
  );
  return (
    <fieldset className="rights-person-picker">
      <legend>
        {label}（已选 {value.length}）
      </legend>
      <label>
        搜索{label}
        <Input
          type="search"
          value={filter}
          data-dirty-ignore
          onChange={(event) => setFilter(event.currentTarget.value)}
          placeholder="账号名或职务"
        />
      </label>
      {options.length === 0 && <p role="status">没有符合条件的人员。</p>}
      <ul className="rights-person-options" aria-label={label}>
        {options.map((person) => (
          <li key={person.id}>
            <label>
              <Checkbox
                checked={value.includes(person.id)}
                disabled={!value.includes(person.id) && value.length >= 30}
                onChange={(event) =>
                  change(
                    event.currentTarget.checked
                      ? [...value, person.id]
                      : value.filter((id) => id !== person.id),
                  )
                }
              />{" "}
              {personLabel(person)}
            </label>
          </li>
        ))}
      </ul>
      {missing.length > 0 && (
        <div>
          <p role="alert">
            有 {missing.length}{" "}
            名既有人员已不在当前获准范围，请核查后移除失效授权。
          </p>
          <Button
            type="button"
            variant="outline"
            onClick={() => change(value.filter((id) => !missing.includes(id)))}
          >
            移除不再符合条件的人员
          </Button>
        </div>
      )}
    </fieldset>
  );
}
