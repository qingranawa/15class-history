import { useEffect, useRef, useState, type FormEvent } from "react";
import { ApiError } from "@/api/client";
import { Button } from "@/components/ui/button";
import { Checkbox, FormField, Input, Textarea } from "@/components/ui/controls";
import { LoadingState, ErrorState } from "@/components/ui/states";
import { Dialog } from "@/components/ui/dialog";
import { useEditor, writeError } from "@/features/editorial/lifecycle";
import { configSchema, type RightsConfig } from "./rights-policy-data";
import { PolicyPeopleSelector } from "./RightsPolicyPeopleSelector";
import "./rights-admin.css";

const path = "/api/rights/admin/config";

function payload(c: RightsConfig) {
  return {
    requested_open: c.requested_open,
    notice_version: c.notice_version,
    privacy_notice: c.privacy_notice,
    retention_days: c.retention_days,
    allowed_handler_ids: c.allowed_handler_ids,
    conflict_screener_ids: c.conflict_screener_ids,
    approved_policy_reference: c.approved_policy_reference,
    anonymous_submission_enabled: c.anonymous_submission_enabled,
    guardian_consent_enabled: c.guardian_consent_enabled,
    guardian_verifier_ids: c.guardian_verifier_ids,
    confirmed_contact: c.confirmed_contact || null,
  };
}

// Match the server's canonical policyText exactly. This is a candidate
// fingerprint, not an approval or a source of authorization.
function policyText(c: RightsConfig) {
  const sort = (ids: number[]) => [...new Set(ids)].sort((a, b) => a - b);
  return JSON.stringify({
    notice_version: c.notice_version,
    privacy_notice: c.privacy_notice,
    retention_days: c.retention_days,
    allowed_handler_ids: sort(c.allowed_handler_ids),
    conflict_screener_ids: sort(c.conflict_screener_ids),
    approved_policy_reference: c.approved_policy_reference,
    anonymous_submission_enabled: c.anonymous_submission_enabled,
    guardian_consent_enabled: c.guardian_consent_enabled,
    guardian_verifier_ids: sort(c.guardian_verifier_ids),
  });
}
async function sha256(value: string) {
  const bytes = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(value),
  );
  return Array.from(new Uint8Array(bytes), (x) =>
    x.toString(16).padStart(2, "0"),
  ).join("");
}

export function RightsPolicyConfig({ close }: { close: () => void }) {
  const editor = useEditor();
  const [saved, setSaved] = useState<RightsConfig | null>(null);
  const [draft, setDraft] = useState<RightsConfig | null>(null);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [failure, setFailure] = useState("");
  const [notice, setNotice] = useState("");
  const [conflict, setConflict] = useState(false);
  const [fingerprints, setFingerprints] = useState<{
    policy: string;
    contact: string;
  } | null>(null);
  const operation = useRef(false);
  const form = useRef<HTMLFormElement>(null);
  const fingerprintGeneration = useRef(0);

  async function load(signal?: AbortSignal) {
    fingerprintGeneration.current += 1;
    setLoading(true);
    setFailure("");
    setNotice("");
    try {
      const result = await editor.read(path, configSchema, {
        signal: signal ?? null,
      });
      if (!signal?.aborted) {
        setSaved(result);
        setDraft(result);
        setConflict(false);
        setFingerprints(null);
        editor.clearDirty();
      }
    } catch (error) {
      if (!signal?.aborted) {
        setFailure(writeError(error));
        // On revocation, retire the private configuration, not just the form.
        if (error instanceof ApiError && [401, 403].includes(error.status)) {
          setSaved(null);
          setDraft(null);
          editor.clearDirty();
        }
      }
    } finally {
      if (!signal?.aborted) setLoading(false);
    }
  }
  useEffect(() => {
    const abort = new AbortController();
    void load(abort.signal);
    return () => {
      fingerprintGeneration.current += 1;
      abort.abort();
    };
    // Initial isolated, authenticated read; subsequent reads are explicit.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function change(patch: Partial<RightsConfig>) {
    if (!draft || !saved || operation.current) return;
    fingerprintGeneration.current += 1;
    const next = { ...draft, ...patch };
    setDraft(next);
    setFingerprints(null);
    setNotice("");
    if (JSON.stringify(payload(next)) === JSON.stringify(payload(saved)))
      editor.clearDirty();
    else editor.markManualDirty();
  }
  async function reload() {
    if (operation.current || !editor.confirmDiscard(true)) return;
    operation.current = true;
    try {
      await editor.runPending(() => load());
    } finally {
      operation.current = false;
    }
  }
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!saved || !draft || operation.current || conflict) return;
    if (
      draft.guardian_consent_enabled &&
      (!draft.confirmed_contact || draft.guardian_verifier_ids.length < 2)
    ) {
      setFailure(
        "启用监护核验须指定至少两名独立核验人员，并使用正式核准的联系渠道。",
      );
      return;
    }
    if (
      draft.requested_open &&
      (!saved.policy_approved || policyText(draft) !== policyText(saved))
    ) {
      setFailure("先关闭申请入口、保存并完成精确政策审批，再明确申请开放。");
      return;
    }
    operation.current = true;
    const submitted = editor.beginFormSave(event.currentTarget);
    fingerprintGeneration.current += 1;
    setBusy(true);
    setFailure("");
    setNotice("");
    try {
      const actual = await editor.writeResult(
        path,
        "PUT",
        payload(draft),
        saved.revision,
        true,
        configSchema,
      );
      setSaved(actual);
      setDraft(actual);
      editor.clearDirty();
      editor.commitFormSave(submitted);
      setFingerprints(null);
      setNotice(
        actual.open
          ? "配置已保存，服务端确认正在受理。"
          : actual.requested_open
            ? "配置已保存，但服务端启用门禁尚未满足，当前仍未开放。"
            : "配置已保存，受理入口保持关闭。",
      );
      editor.refreshQueries();
    } catch (error) {
      setFailure(writeError(error));
      if (!(error instanceof ApiError) || error.status >= 500)
        setConflict(true);
      if (error instanceof ApiError && error.status === 409) {
        setConflict(true);
        setFailure(
          "配置修订冲突或精确政策/联系渠道尚未批准；原输入保留。请先重新读取核对，不自动重试。",
        );
      }
      if (error instanceof ApiError && [401, 403].includes(error.status)) {
        setSaved(null);
        setDraft(null);
        editor.clearDirty();
      }
    } finally {
      operation.current = false;
      setBusy(false);
    }
  }
  function closePolicy() {
    if (operation.current) return;
    const changed =
      !!draft &&
      !!saved &&
      JSON.stringify(payload(draft)) !== JSON.stringify(payload(saved));
    if (changed && !window.confirm("当前制度配置尚未保存，确定放弃吗？"))
      return;
    // This dialog owns its controlled draft; do not discard unrelated forms.
    if (form.current) editor.commitFormSave(editor.beginFormSave(form.current));
    editor.clearManualDirty();
    close();
  }
  return (
    <Dialog
      open
      title="权利制度配置"
      description="正式政策及实际授权人员配置。保存并不代表受理入口已开放。"
      onOpenChange={(open) => {
        if (!open) closePolicy();
      }}
    >
      <section className="rights-policy-config" aria-label="权利制度配置">
        {loading && <LoadingState label="正在读取实际制度配置" />}
        {failure && <p role="alert">{failure}</p>}
        {!loading && !saved && !failure && <ErrorState title="配置不可用" />}
        {!loading && (!saved || !draft) && (
          <Button variant="outline" onClick={() => void reload()}>
            重新读取配置
          </Button>
        )}
        {saved && draft && !loading && (
          <>
            <section
              className="rights-detail__section"
              aria-label="服务端启用状态"
            >
              <h3>实际服务状态</h3>
              <p role="status">
                当前{saved.open ? "正在受理" : "未开放"} · 修订 {saved.revision}
              </p>
              <ul>
                <li>
                  正式政策与环境哈希门禁：
                  {saved.policy_approved ? "已核准" : "未满足"}
                </li>
                {saved.anonymous_amendment_effective && (
                  <li>
                    独立匿名举报追加批准：
                    {saved.anonymous_submission_effective
                      ? "正在接收"
                      : "已暂停新申请，保留已受理事项办理"}
                    。不改写现有主政策。
                  </li>
                )}
                <li>
                  联系信息公开门禁：
                  {saved.contact_approved ? "已核准" : "未满足"}
                </li>
                <li>
                  监护确认：
                  {saved.guardian_enabled ? "已启用（仍需逐案核验）" : "未启用"}
                </li>
                <li>
                  本人史事查询：{saved.lookup_enabled ? "已启用" : "未启用"}
                </li>
                <li>
                  扩展工单流转：{saved.lifecycle_enabled ? "已启用" : "未启用"}
                </li>
              </ul>
              <p className="rights-muted">
                仅显示服务端实际返回的状态；配置保存不代表政策批准、环境门禁通过或已开放。
              </p>
            </section>
            <form
              ref={form}
              className="editorial-form"
              method="post"
              onSubmit={(event) => void save(event)}
            >
              <fieldset disabled={busy}>
                <section className="rights-detail__section">
                  <h3>正式告知与保留期限</h3>
                  <FormField
                    label="告知版本"
                    hint="更改个人信息处理说明时必须使用新的版本。"
                  >
                    <Input
                      maxLength={100}
                      value={draft.notice_version}
                      onChange={(e) =>
                        change({ notice_version: e.currentTarget.value })
                      }
                    />
                  </FormField>
                  <FormField label="个人信息处理说明">
                    <Textarea
                      rows={7}
                      maxLength={12000}
                      value={draft.privacy_notice}
                      onChange={(e) =>
                        change({ privacy_notice: e.currentTarget.value })
                      }
                    />
                  </FormField>
                  <FormField
                    label="实际批准依据"
                    hint="填写真实制度及批准记录，不得编造批准或编号。"
                  >
                    <Textarea
                      rows={3}
                      maxLength={1000}
                      value={draft.approved_policy_reference}
                      onChange={(e) =>
                        change({
                          approved_policy_reference: e.currentTarget.value,
                        })
                      }
                    />
                  </FormField>
                  <FormField
                    label="保留天数"
                    hint="0 表示尚未配置；正式受理需按已核准的必要最短期限设置。"
                  >
                    <Input
                      type="number"
                      min={0}
                      max={3650}
                      step={1}
                      required
                      value={draft.retention_days}
                      onChange={(e) =>
                        change({
                          retention_days: Number(e.currentTarget.value),
                        })
                      }
                    />
                  </FormField>
                </section>
                <section className="rights-detail__section">
                  <h3>办理与回避人员</h3>
                  <p>
                    只列出现有职权符合条件的在用账号。名单需要正式授权，办理具体事项仍须依法依章回避。
                  </p>
                  <PolicyPeopleSelector
                    label="获准办理人员"
                    items={draft.eligible_handlers}
                    value={draft.allowed_handler_ids}
                    change={(ids) =>
                      change({
                        allowed_handler_ids: ids,
                        conflict_screener_ids:
                          draft.conflict_screener_ids.filter((id) =>
                            ids.includes(id),
                          ),
                        guardian_verifier_ids:
                          draft.guardian_verifier_ids.filter((id) =>
                            ids.includes(id),
                          ),
                      })
                    }
                  />
                  <PolicyPeopleSelector
                    label="独立回避筛查人员"
                    items={draft.eligible_handlers.filter((p) =>
                      draft.allowed_handler_ids.includes(p.id),
                    )}
                    value={draft.conflict_screener_ids}
                    change={(ids) => change({ conflict_screener_ids: ids })}
                  />
                </section>
                <section className="rights-detail__section">
                  <h3>监护核验与联系渠道</h3>
                  <label className="rights-policy-check">
                    <Checkbox
                      checked={draft.guardian_consent_enabled}
                      onChange={(e) =>
                        change({
                          guardian_consent_enabled: e.currentTarget.checked,
                        })
                      }
                    />{" "}
                    启用未满十四周岁监护核验（仍需服务端批准及逐案真实同意）
                  </label>
                  <PolicyPeopleSelector
                    label="监护核验人员"
                    items={draft.eligible_handlers.filter((p) =>
                      draft.allowed_handler_ids.includes(p.id),
                    )}
                    value={draft.guardian_verifier_ids}
                    change={(ids) => change({ guardian_verifier_ids: ids })}
                  />
                  <FormField
                    label="经批准公开的联系信息"
                    hint="未经明确公开许可不得填写私人或内部受理联系方式。服务端必须精确批准后才可公开。"
                  >
                    <Input
                      maxLength={500}
                      value={draft.confirmed_contact ?? ""}
                      onChange={(e) =>
                        change({
                          confirmed_contact: e.currentTarget.value || null,
                        })
                      }
                    />
                  </FormField>
                  <label className="rights-policy-check">
                    <Checkbox
                      checked={draft.anonymous_submission_enabled}
                      onChange={(e) =>
                        change({
                          anonymous_submission_enabled: e.currentTarget.checked,
                        })
                      }
                    />{" "}
                    允许依正式政策匿名提交
                  </label>
                </section>
                <section className="rights-detail__section">
                  <h3>启用请求及部署核验</h3>
                  <label className="rights-policy-check">
                    <Checkbox
                      checked={draft.requested_open}
                      disabled={!saved.policy_approved && !draft.requested_open}
                      onChange={(e) =>
                        change({ requested_open: e.currentTarget.checked })
                      }
                    />{" "}
                    请求开放受理入口
                  </label>
                  <p>
                    默认保持关闭。政策批准后仍须明确选中开放并保存，实际开放取决于服务端环境门禁。
                  </p>
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => {
                      const snapshot = draft;
                      const generation = ++fingerprintGeneration.current;
                      void Promise.all([
                        sha256(policyText(snapshot)),
                        snapshot.confirmed_contact
                          ? sha256(snapshot.confirmed_contact)
                          : Promise.resolve(""),
                      ])
                        .then(([policy, contact]) => {
                          if (generation === fingerprintGeneration.current)
                            setFingerprints({ policy, contact });
                        })
                        .catch(() => setFailure("无法计算候选指纹。"));
                    }}
                  >
                    计算候选政策指纹
                  </Button>
                  {fingerprints && (
                    <div className="rights-policy-fingerprints">
                      <p>
                        候选政策 SHA-256：<code>{fingerprints.policy}</code>
                      </p>
                      {fingerprints.contact && (
                        <p>
                          候选联系方式 SHA-256：
                          <code>{fingerprints.contact}</code>
                        </p>
                      )}
                      <p>候选指纹仅用于独立核准与部署比对，不是正式批准。</p>
                    </div>
                  )}
                </section>
                <div className="rights-actions">
                  <Button type="submit" disabled={conflict}>
                    {busy ? "正在保存…" : "保存制度配置"}
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => void reload()}
                    disabled={busy}
                  >
                    重新读取配置
                  </Button>
                </div>
              </fieldset>
            </form>
            {notice && <p role="status">{notice}</p>}
          </>
        )}
      </section>
    </Dialog>
  );
}
