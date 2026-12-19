import { useState, type FormEvent, type ReactNode } from "react";
import { ApiError } from "@/api/client";
import { Button } from "@/components/ui/button";
import { writeError } from "./lifecycle";

import { Checkbox, Input } from "@/components/ui/controls";

export type Choice = { id: number; label: string };

export function AssociationPicker({
  name,
  label,
  choices,
  initial = [],
  ordered = false,
  changed,
}: {
  name: string;
  label: string;
  choices: Choice[];
  initial?: number[];
  ordered?: boolean;
  changed?: () => void;
}) {
  const [value, setValue] = useState(initial);
  const [term, setTerm] = useState("");
  const matches = choices.filter((item) =>
    item.label.toLocaleLowerCase().includes(term.toLocaleLowerCase()),
  );
  const labels = new Map(choices.map((item) => [item.id, item.label]));
  function assign(next: number[]) {
    setValue(next);
    changed?.();
  }
  function move(index: number, step: number) {
    const next = index + step;
    if (next < 0 || next >= value.length) return;
    const copy = [...value];
    const id = copy[index];
    const neighbor = copy[next];
    if (id === undefined || neighbor === undefined) return;
    copy[index] = neighbor;
    copy[next] = id;
    assign(copy);
  }
  return (
    <fieldset className="editorial-picker">
      <legend>{label}</legend>
      <Input type="hidden" name={name} value={value.join(",")} />
      <label>
        搜索{label}
        <Input
          type="search"
          value={term}
          onChange={(event) => setTerm(event.currentTarget.value)}
        />
      </label>
      <ul className="editorial-choices">
        {matches.map((item) => (
          <li key={item.id}>
            <label>
              <Checkbox
                checked={value.includes(item.id)}
                onChange={(event) =>
                  assign(
                    event.currentTarget.checked
                      ? [...value, item.id]
                      : value.filter((id) => id !== item.id),
                  )
                }
              />{" "}
              {item.label}
            </label>
          </li>
        ))}
      </ul>
      {!matches.length && <p>暂无可选项。</p>}
      {value.length > 0 && (
        <ol aria-label={`已选${label}`} className="editorial-selected">
          {value.map((id, index) => (
            <li key={id}>
              <span>{labels.get(id) ?? "当前不可见的关联"}</span>
              {ordered && (
                <span className="editorial-actions">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={index === 0}
                    onClick={() => move(index, -1)}
                    aria-label={`上移${labels.get(id) ?? "关联"}`}
                  >
                    上移
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={index === value.length - 1}
                    onClick={() => move(index, 1)}
                    aria-label={`下移${labels.get(id) ?? "关联"}`}
                  >
                    下移
                  </Button>
                </span>
              )}
              {labels.has(id) && (
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  aria-label={`取消关联${labels.get(id)}`}
                  onClick={() => assign(value.filter((entry) => entry !== id))}
                >
                  移除
                </Button>
              )}
            </li>
          ))}
        </ol>
      )}
    </fieldset>
  );
}

export function SafeForm({
  children,
  save,
  after,
  label = "保存",
  dirty,
  reload,
  onUnavailable,
}: {
  children: ReactNode;
  save: (data: FormData) => Promise<void>;
  after?: () => void;
  label?: string;
  dirty?: () => void;
  reload?: () => void;
  onUnavailable?: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [conflict, setConflict] = useState(false);
  const [retired, setRetired] = useState(false);
  const [notice, setNotice] = useState<{
    failed: boolean;
    text: string;
  } | null>(null);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || conflict) return;
    const data = new FormData(event.currentTarget);
    setNotice(null);
    setBusy(true);
    try {
      await save(data);
      setNotice({ failed: false, text: "已保存。" });
      after?.();
    } catch (error) {
      if (error instanceof ApiError) {
        if (error.status === 404) {
          setRetired(true);
          onUnavailable?.();
        }
        if (error.status === 409 && error.currentRevision !== undefined)
          setConflict(true);
      }
      setNotice({ failed: true, text: writeError(error) });
    } finally {
      setBusy(false);
    }
  }
  if (retired)
    return (
      <p role="alert">内容已不存在或不可访问。已清除原编辑表单，请重新读取。</p>
    );
  return (
    <form
      className="editorial-form"
      method="post"
      onSubmit={(event) => {
        void submit(event);
      }}
      onChange={dirty}
    >
      <fieldset disabled={busy}>
        {children}
        <Button type="submit" disabled={conflict}>
          {busy ? "正在保存…" : label}
        </Button>
        {conflict && reload && (
          <Button type="button" variant="outline" onClick={reload}>
            重新读取
          </Button>
        )}
      </fieldset>
      {notice && <p role={notice.failed ? "alert" : "status"}>{notice.text}</p>}
    </form>
  );
}

export function formValue(form: FormData, name: string) {
  return String(form.get(name) ?? "");
}
export function formIds(form: FormData, name: string) {
  return formValue(form, name)
    .split(",")
    .map(Number)
    .filter((id) => Number.isSafeInteger(id) && id > 0);
}
export function levelOptions(max: number) {
  return Array.from({ length: max + 1 }, (_, level) => (
    <option value={level} key={level}>
      Lv.{level}
    </option>
  ));
}
