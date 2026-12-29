import { useRef, useState } from "react";
import "./association-order.css";
import { Button } from "@/components/ui/button";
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
  const fieldset = useRef<HTMLFieldSetElement>(null);
  const [term, setTerm] = useState("");
  const dragged = useRef<number | null>(null);
  const [dropTarget, setDropTarget] = useState<number | null>(null);
  const [orderNotice, setOrderNotice] = useState("");
  const matches = choices.filter((item) =>
    item.label.toLocaleLowerCase().includes(term.toLocaleLowerCase()),
  );
  const labels = new Map(choices.map((item) => [item.id, item.label]));
  function assign(next: number[]) {
    setValue(next);
    fieldset.current?.dispatchEvent(
      new Event("form-draft-change", { bubbles: true }),
    );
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
    setOrderNotice(`${labels.get(id) ?? "关联"}已移动至第${next + 1}项。`);
  }
  function drop(id: number) {
    const source = dragged.current;
    dragged.current = null;
    setDropTarget(null);
    if (source === null || source === id) return;
    const from = value.indexOf(source);
    const to = value.indexOf(id);
    if (from < 0 || to < 0) return;
    const copy = value.filter((entry) => entry !== source);
    copy.splice(to, 0, source);
    assign(copy);
    setOrderNotice(`${labels.get(source) ?? "关联"}已移动至第${to + 1}项。`);
  }
  return (
    <fieldset ref={fieldset} className="editorial-picker">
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
      <ul className="editorial-choices" data-dirty-ignore="">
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
        <>
          {ordered && (
            <p className="editorial-order-help">
              拖动条目调整顺序；键盘与触屏可使用上移、下移。排序将在保存后生效。
            </p>
          )}
          {ordered && (
            <p aria-live="polite" className="editorial-order-notice">
              {orderNotice}
            </p>
          )}
          <ol aria-label={`已选${label}`} className="editorial-selected">
            {value.map((id, index) => (
              <li
                key={id}
                data-order-drop={
                  ordered && dropTarget === id ? "true" : undefined
                }
                onDragOver={
                  ordered
                    ? (event) => {
                        if (dragged.current === null) return;
                        event.preventDefault();
                        event.dataTransfer.dropEffect = "move";
                        setDropTarget(id);
                      }
                    : undefined
                }
                onDrop={
                  ordered
                    ? (event) => {
                        if (dragged.current === null) return;
                        event.preventDefault();
                        drop(id);
                      }
                    : undefined
                }
              >
                <span>{labels.get(id) ?? "当前不可见的关联"}</span>
                {ordered && (
                  <span
                    className="editorial-order-handle"
                    draggable
                    aria-hidden="true"
                    onDragStart={(event) => {
                      dragged.current = id;
                      event.dataTransfer.effectAllowed = "move";
                      event.dataTransfer.setData("text/plain", String(id));
                    }}
                    onDragEnd={() => {
                      dragged.current = null;
                      setDropTarget(null);
                    }}
                  >
                    拖动排序
                  </span>
                )}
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
                    onClick={() =>
                      assign(value.filter((entry) => entry !== id))
                    }
                  >
                    移除
                  </Button>
                )}
              </li>
            ))}
          </ol>
        </>
      )}
    </fieldset>
  );
}
