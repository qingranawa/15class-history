import { useEffect, useState, type Dispatch, type SetStateAction } from "react";
import { useQuery } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/controls";
import { roleLabel } from "@/session/staff-roles";
import { useEditor } from "@/features/editorial/lifecycle";
import {
  subjectOptionsSchema,
  type HandlerOption,
  type SubjectOption,
} from "./rights-admin-data";

function personLabel(person: HandlerOption) {
  return `${person.username} · ${person.role === "user" ? "普通账号" : roleLabel(person.role)}`;
}
export function HandlerSelector({
  items,
  value,
  disabled,
  change,
}: {
  items: HandlerOption[];
  value: string;
  disabled: boolean;
  change: (value: string) => void;
}) {
  const [filter, setFilter] = useState("");
  const current = items.find((person) => String(person.id) === value);
  const needle = filter.trim().toLocaleLowerCase();
  const options = items.filter((person) =>
    personLabel(person).toLocaleLowerCase().includes(needle),
  );
  return (
    <fieldset className="rights-person-picker" disabled={disabled}>
      <legend>分派办理人员</legend>
      <p className="rights-muted">仅列出服务端核准且不需要回避的办理人员。</p>
      <label>
        搜索办理人员
        <Input
          type="search"
          value={filter}
          maxLength={50}
          data-dirty-ignore
          onChange={(event) => setFilter(event.currentTarget.value)}
          placeholder="账号名或职务"
        />
      </label>
      <Input type="hidden" name="assignee" value={value} />
      {current && (
        <p className="rights-person-current">已选：{personLabel(current)}</p>
      )}
      {options.length === 0 && (
        <p role="status">没有符合条件的获准办理人员。</p>
      )}
      <ul className="rights-person-options" aria-label="获准办理人员">
        {options.map((person) => (
          <li key={person.id}>
            <Button
              variant={String(person.id) === value ? "default" : "outline"}
              type="button"
              aria-pressed={String(person.id) === value}
              onClick={() => change(String(person.id))}
            >
              {personLabel(person)}
            </Button>
          </li>
        ))}
      </ul>
    </fieldset>
  );
}

export function SubjectSelector({
  caseId,
  revision,
  multiple,
  value,
  ready,
  required,
  disabled,
  noImplication,
  change,
}: {
  caseId: string;
  revision: number;
  multiple: boolean;
  value: SubjectOption[];
  ready: Dispatch<SetStateAction<boolean>>;
  required: Dispatch<SetStateAction<number[]>>;
  disabled: boolean;
  noImplication: boolean;
  change: (value: SubjectOption[]) => void;
}) {
  const { identity, epoch, read } = useEditor();
  const [term, setTerm] = useState("");
  const [committed, setCommitted] = useState("");
  const [searchError, setSearchError] = useState("");
  const query = useQuery({
    queryKey: [
      "rights-subject-options",
      identity.id,
      epoch,
      caseId,
      revision,
      committed,
    ],
    queryFn: ({ signal }) =>
      read("/api/rights/admin/subject-options", subjectOptionsSchema, {
        method: "POST",
        signal,
        body: JSON.stringify({
          case_id: caseId,
          ...(committed ? { username: committed } : {}),
        }),
      }),
    retry: false,
    staleTime: 0,
    gcTime: 0,
    networkMode: "always",
  });
  const actual = query.isSuccess && !query.isError ? query.data : undefined;
  useEffect(() => {
    ready(!!actual);
    if (actual) required(actual.required_ids);
  }, [actual, required, ready]);
  const requiredMissing =
    actual?.required_ids.filter(
      (id) => !actual.required.some((person) => person.id === id),
    ) ?? [];
  function search() {
    const next = term.trim();
    if (next.length < 2) {
      setSearchError("请填写已独立核实的完整账号名。");
      return;
    }
    setSearchError("");
    if (next === committed) void query.refetch();
    else setCommitted(next);
  }
  function choose(person: SubjectOption) {
    if (disabled || noImplication) return;
    if (value.some((item) => item.id === person.id))
      change(value.filter((item) => item.id !== person.id));
    else if (multiple && value.length < 24) change([...value, person]);
    else if (!multiple) change([person]);
  }
  const selected = (person: SubjectOption) =>
    value.some((item) => item.id === person.id);
  const pick = (person: SubjectOption) => (
    <Button
      type="button"
      variant={selected(person) ? "default" : "outline"}
      aria-pressed={selected(person)}
      disabled={
        disabled ||
        noImplication ||
        (!selected(person) && multiple && value.length >= 24)
      }
      onClick={() => choose(person)}
    >
      {personLabel(person)}
      {!person.active ? " · 历史停用账号" : ""}
      {selected(person) ? " · 已选" : ""}
    </Button>
  );
  return (
    <fieldset className="rights-person-picker" disabled={disabled}>
      <legend>
        {multiple ? "核验并选择关联账号" : "核验并选择被举报账号"}
      </legend>
      <p className="rights-muted">
        仅在本事项获准独立筛查范围内，按已核实的完整账号名查询；不会浏览全班名册、申请人或联系方式。选择不等同于举报事实认定。
      </p>
      <Input
        type="hidden"
        name="subject_user_ids"
        value={value.map((person) => person.id).join(",")}
      />
      <label>
        查询完整账号名
        <Input
          type="search"
          value={term}
          maxLength={50}
          data-dirty-ignore
          onChange={(event) => setTerm(event.currentTarget.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault();
              if (!query.isFetching && !noImplication) search();
            }
          }}
          placeholder="已独立核实的账号名"
        />
      </label>
      <Button
        type="button"
        variant="outline"
        onClick={search}
        disabled={noImplication || query.isFetching}
      >
        查询账号
      </Button>
      {searchError && <p role="alert">{searchError}</p>}
      {query.isPending ? (
        <p role="status">正在核验本事项回避范围…</p>
      ) : query.isError ? (
        <div>
          <p role="alert">回避范围暂不可读取。</p>
          <Button
            type="button"
            variant="outline"
            onClick={() => void query.refetch()}
          >
            重新读取
          </Button>
        </div>
      ) : (
        actual && (
          <>
            {actual.required_ids.length > 0 && (
              <section aria-label="已登记回避对象">
                <h4>必须保留的既有回避对象</h4>
                <p>逐项核实并选择，不能通过解除选择绕过既有回避。</p>
                <ul className="rights-person-options">
                  {actual.required.map((person) => (
                    <li key={person.id}>{pick(person)}</li>
                  ))}
                </ul>
                {requiredMissing.length > 0 && (
                  <p role="alert">
                    部分既有标识尚无法解析为有效账号，暂不可提交；须实际独立核查，不能以其他账号替换。
                  </p>
                )}
              </section>
            )}
            {committed === term.trim() &&
              committed &&
              (actual.matches.length ? (
                <ul className="rights-person-options" aria-label="账号查询结果">
                  {actual.matches.map((person) => (
                    <li key={person.id}>
                      {actual.required_ids.includes(person.id) ? (
                        <p>{personLabel(person)} · 已在既有回避对象中列示</p>
                      ) : (
                        pick(person)
                      )}
                    </li>
                  ))}
                </ul>
              ) : (
                <p role="status">未找到完全匹配且可核验的账号。</p>
              ))}
          </>
        )
      )}
      <section aria-label="已选回避对象">
        <h4>
          已核验并选择（{value.length}
          {multiple ? " / 24" : ""}）
        </h4>
        {value.length ? (
          <ul className="rights-person-options">
            {value.map((person) => (
              <li key={person.id}>
                {personLabel(person)}{" "}
                <Button
                  type="button"
                  variant="outline"
                  aria-label={`移除 ${person.username}`}
                  onClick={() =>
                    change(value.filter((item) => item.id !== person.id))
                  }
                >
                  移除
                </Button>
              </li>
            ))}
          </ul>
        ) : (
          <p>尚未选择账号。</p>
        )}
      </section>
    </fieldset>
  );
}
