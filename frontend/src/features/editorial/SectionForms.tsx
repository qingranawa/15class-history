import { useRef, useState, type FormEvent, type ReactNode } from "react";
import { ApiError } from "@/api/client";
import { Button } from "@/components/ui/button";
import { writeError } from "./lifecycle";

export function SafeForm({
  children,
  save,
  after,
  label = "保存",
  dirty,
  reload,
  onUnavailable,
  renderToolbar,
  cancel,
}: {
  children: ReactNode;
  save: (data: FormData) => Promise<void>;
  after?: () => void;
  label?: string;
  dirty?: () => void;
  reload?: () => void | Promise<boolean>;
  onUnavailable?: () => void;
  renderToolbar?: (actions: {
    returnAction: ReactNode;
    submitAction: ReactNode;
  }) => ReactNode;
  cancel?: (() => void) | undefined;
}) {
  const operation = useRef(false);
  const [busy, setBusy] = useState(false);
  const [reloading, setReloading] = useState(false);
  const [conflict, setConflict] = useState(false);
  const [retired, setRetired] = useState(false);
  const [notice, setNotice] = useState<{
    failed: boolean;
    text: string;
  } | null>(null);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (operation.current || conflict) return;
    operation.current = true;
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
      operation.current = false;
      setBusy(false);
    }
  }
  async function reloadLatest() {
    if (!reload || operation.current) return;
    operation.current = true;
    setReloading(true);
    try {
      if ((await reload()) === false)
        setNotice({ failed: true, text: "重新读取失败，请稍后重试。" });
    } catch {
      setNotice({ failed: true, text: "重新读取失败，请稍后重试。" });
    } finally {
      operation.current = false;
      setReloading(false);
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
      {renderToolbar?.({
        returnAction: cancel && (
          <Button
            type="button"
            variant="outline"
            disabled={busy || reloading}
            onClick={cancel}
          >
            取消
          </Button>
        ),
        submitAction: (
          <Button type="submit" disabled={busy || reloading || conflict}>
            {busy ? "正在保存…" : label}
          </Button>
        ),
      })}
      <fieldset disabled={busy || reloading}>
        {children}
        {!renderToolbar && (
          <Button type="submit" disabled={conflict}>
            {busy ? "正在保存…" : label}
          </Button>
        )}
        {conflict && reload && (
          <Button
            type="button"
            variant="outline"
            onClick={() => void reloadLatest()}
          >
            {reloading ? "正在读取…" : "重新读取"}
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
export function levelOptions(max: number) {
  return Array.from({ length: max + 1 }, (_, level) => (
    <option value={level} key={level}>
      Lv.{level}
    </option>
  ));
}
