import { useEffect, useRef, useState } from "react";
import { z } from "zod/mini";
import { Button } from "@/components/ui/button";
import { FormField, Input } from "@/components/ui/controls";
import { useSession } from "@/session/session-context";
import {
  caseSchema,
  guestRequest,
  issueName,
  post,
  safeError,
  statusLabel,
} from "./rights-model";

const recordOptions = z.looseObject({
  items: z.array(
    z.looseObject({
      id: z.number(),
      title: z.string(),
      date: z.nullish(z.string()),
      grade: z.nullish(z.string()),
      type: z.string(),
      access_level: z.number(),
    }),
  ),
});
const personOptions = z.looseObject({
  items: z.array(z.object({ id: z.number(), name: z.string() })),
});
const caseOptions = z.looseObject({
  items: z.array(
    z.looseObject({
      case_id: z.string(),
      type: z.string(),
      status: z.string(),
      created_at: z.string(),
    }),
  ),
});
type Choice = { id: string; label: string; context?: string; access?: number };
type Kind = "records" | "people" | "cases";
const labels: Record<Kind, string> = {
  records: "史事",
  people: "本人人物档案",
  cases: "本人原工单",
};

export function RightsSelector({
  kind,
  value,
  onSelect,
  hint,
}: {
  kind: Kind;
  value: string;
  onSelect: (choice: Choice | null) => void;
  hint?: string;
}) {
  const { snapshot, request } = useSession();
  const [term, setTerm] = useState("");
  const [items, setItems] = useState<Choice[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [selected, setSelected] = useState<Choice | null>(null);
  const active = useRef<AbortController | null>(null);
  useEffect(() => () => active.current?.abort(), []);
  const canSearch = kind === "records" || Boolean(snapshot.identity && request);
  async function search() {
    if (!canSearch || active.current) return;
    const ctrl = new AbortController();
    active.current = ctrl;
    setBusy(true);
    setError("");
    setItems(null);
    try {
      const send = snapshot.identity && request ? request : guestRequest;
      const init = {
        ...post({ query: term.trim(), page: 1, page_size: 20 }),
        signal: ctrl.signal,
      };
      const path = "/api/rights/options/" + kind;
      const next: Choice[] =
        kind === "records"
          ? (await send(path, recordOptions, init)).items.map((item) => ({
              id: String(item.id),
              label: item.title,
              context: [item.grade, item.date].filter(Boolean).join(" · "),
              access: item.access_level,
            }))
          : kind === "people"
            ? (await send(path, personOptions, init)).items.map((item) => ({
                id: String(item.id),
                label: item.name,
              }))
            : (await send(path, caseOptions, init)).items.map((item) => ({
                id: item.case_id,
                label: issueName(item.type),
                context: statusLabel(item.status) + " · " + item.created_at,
              }));
      if (!ctrl.signal.aborted) setItems(next);
    } catch (failure) {
      if (!ctrl.signal.aborted) setError(safeError(failure));
    } finally {
      if (active.current === ctrl) {
        active.current = null;
        setBusy(false);
      }
    }
  }
  function choose(choice: Choice | null) {
    setSelected(choice);
    onSelect(choice);
    setItems(null);
    setError("");
  }
  return (
    <div className="rights-option-picker">
      <FormField
        label={`搜索${labels[kind]}（选填）`}
        hint={hint ?? "仅显示有权查阅的匹配项。找不到时请填写已知线索。"}
      >
        <Input
          type="search"
          value={term}
          disabled={!canSearch || busy}
          onChange={(e) => {
            setTerm(e.currentTarget.value);
            setItems(null);
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              void search();
            }
          }}
          maxLength={100}
        />
      </FormField>
      {canSearch ? (
        <Button
          type="button"
          variant="outline"
          disabled={busy}
          onClick={() => void search()}
        >
          {busy ? "正在检索…" : `查找${labels[kind]}`}
        </Button>
      ) : (
        <p className="rights-muted">
          登录并完成必要核验后可选择本人关联；也可提供遗漏事项线索。
        </p>
      )}
      {value && (
        <div className="rights-selected-option">
          <span>
            {selected?.id === value
              ? selected.label
              : kind === "records"
                ? "已关联当前史事"
                : "已关联本人原工单"}
          </span>
          <Button type="button" variant="ghost" onClick={() => choose(null)}>
            取消关联
          </Button>
        </div>
      )}
      {error && (
        <p role="status" className="rights-error">
          {error} 请提供可定位线索。
        </p>
      )}
      {items && (
        <ul
          className="rights-option-list"
          aria-label={labels[kind] + "搜索结果"}
        >
          {items.map((item) => (
            <li key={item.id}>
              <Button
                type="button"
                variant="ghost"
                onClick={() => choose(item)}
              >
                <span>{item.label}</span>
                {item.context && <small>{item.context}</small>}
              </Button>
            </li>
          ))}
          {!items.length && (
            <li className="rights-muted">
              没有匹配的获准条目。可填写已知线索。
            </li>
          )}
        </ul>
      )}
      {kind === "cases" && value && <OriginalDecision caseId={value} />}
    </div>
  );
}
function OriginalDecision({ caseId }: { caseId: string }) {
  const { snapshot, request } = useSession();
  const [decision, setDecision] = useState<string | null>(null);
  useEffect(() => {
    setDecision(null);
    if (!request || !snapshot.identity || !/^QR-[a-f0-9]{32}$/.test(caseId))
      return;
    const ctrl = new AbortController();
    void request(
      "/api/rights/cases/" + encodeURIComponent(caseId),
      caseSchema,
      { signal: ctrl.signal },
    )
      .then((result) => {
        if (!ctrl.signal.aborted)
          setDecision(result.feedback || "当前可查记录尚无正式回复。");
      })
      .catch(() => {
        if (!ctrl.signal.aborted)
          setDecision("无法核验原处理决定，可继续提供必要线索。");
      });
    return () => ctrl.abort();
  }, [caseId, request, snapshot.identity]);
  return decision !== null ? (
    <div className="rights-original-decision">
      <strong>原处理决定（已授权记录）</strong>
      <p>{decision}</p>
    </div>
  ) : null;
}
