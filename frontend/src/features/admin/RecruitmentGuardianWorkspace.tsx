import { useRef, useState, type FormEvent } from "react";
import { useQuery } from "@tanstack/react-query";
import { z } from "zod/mini";
import { Button } from "@/components/ui/button";
import { Checkbox, Input, Select } from "@/components/ui/controls";
import { Dialog } from "@/components/ui/dialog";
import { useEditor, queryData } from "@/features/editorial/lifecycle";
import { ApiError } from "@/api/client";

const base = "/api/recruitment/admin/guardian-grants";
const configSchema = z.object({ notice_version: z.string() });
const statuses = z.enum([
  "pending",
  "approved",
  "confirmed",
  "consumed",
  "revoked",
  "expired",
]);
const methods = z.enum(["in_person_verified", "verified_official_channel"]);
const grantSchema = z.object({
  grant_id: z.string(),
  status: statuses,
  verification_reference: z.string(),
  verification_method: methods,
  issued_by: z.int(),
  approved_by: z.nullable(z.int()),
  created_at: z.string(),
  expires_at: z.string(),
  revision: z.int().check(z.nonnegative()),
});
const listSchema = z.object({
  items: z.array(grantSchema),
  total: z.int().check(z.nonnegative()),
});
const approvalSchema = z.object({
  guardian_confirmation_token: z.string().check(z.minLength(1)),
});
type Grant = z.infer<typeof grantSchema>;
const labels: Record<Grant["status"], string> = {
  pending: "待独立核验",
  approved: "凭据待确认",
  confirmed: "监护人已确认",
  consumed: "已关联申请",
  revoked: "已撤销",
  expired: "已过期",
};
const methodLabels: Record<Grant["verification_method"], string> = {
  in_person_verified: "现场核验",
  verified_official_channel: "已核实官方私有渠道",
};
const checks = [
  "已实际核验监护人身份",
  "已实际核验监护关系",
  "已实际核验私有确认渠道",
  "已核验监护人同意最小核验信息处理",
] as const;
const referencePattern = /^[A-Za-z][A-Za-z0-9._-]{7,99}$/;
function InitialVerification({
  noticeVersion,
  locked,
  submit,
}: {
  noticeVersion: string;
  locked: boolean;
  submit: (body: object, form: HTMLFormElement) => Promise<boolean>;
}) {
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [ref, setRef] = useState("");
  const [method, setMethod] =
    useState<Grant["verification_method"]>("in_person_verified");
  const [verified, setVerified] = useState([false, false, false, false]);
  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (locked || !verified.every(Boolean) || !referencePattern.test(ref))
      return;
    if (
      !window.confirm(
        "确认实际完成首次监护核验并取得最小信息处理同意？此操作不签发确认凭据。",
      )
    )
      return;
    if (
      await submit(
        {
          name: name.trim(),
          email: email.trim(),
          verification_reference: ref,
          verification_method: method,
          identity_verified: true,
          relationship_verified: true,
          private_channel_verified: true,
          precheck_consent_verified: true,
          notice_version: noticeVersion,
        },
        event.currentTarget,
      )
    ) {
      setName("");
      setEmail("");
      setRef("");
      setVerified([false, false, false, false]);
    }
  }
  return (
    <form
      className="editorial-form recruitment-admin__form"
      onSubmit={(event) => void onSubmit(event)}
    >
      <fieldset disabled={locked}>
        <legend>首次实际核验</legend>
        <p>
          只登记待绑定的申请人信息和不含个人信息的真实证据编号，不上传监护材料。监护人原始身份材料经已批准渠道另行保管。
        </p>
        <label>
          申请人姓名
          <Input
            required
            autoComplete="off"
            value={name}
            maxLength={80}
            onChange={(e) => setName(e.currentTarget.value)}
          />
        </label>
        <label>
          申请人联系邮箱
          <Input
            required
            autoComplete="off"
            type="email"
            value={email}
            maxLength={254}
            onChange={(e) => setEmail(e.currentTarget.value)}
          />
        </label>
        <label>
          核验依据编号
          <Input
            required
            autoComplete="off"
            value={ref}
            maxLength={100}
            onChange={(e) => setRef(e.currentTarget.value)}
          />
        </label>
        <p>
          编号仅关联已按制度保存的真实核验依据，不写入姓名、联系方式或其他身份资料。
        </p>
        <label>
          实际核验方式
          <Select
            value={method}
            onChange={(e) => {
              const result = methods.safeParse(e.currentTarget.value);
              if (result.success) setMethod(result.data);
            }}
          >
            {Object.entries(methodLabels).map(([key, value]) => (
              <option key={key} value={key}>
                {value}
              </option>
            ))}
          </Select>
        </label>
        <p>当前信息处理说明版本：{noticeVersion}</p>
        {checks.map((label, index) => (
          <label key={label} className="recruitment-admin__check">
            <Checkbox
              checked={verified[index]}
              onChange={(e) => {
                const checked = e.currentTarget.checked;
                setVerified((current) =>
                  current.map((value, i) => (i === index ? checked : value)),
                );
              }}
            />
            {label}
          </label>
        ))}
        <Button
          type="submit"
          disabled={
            locked ||
            !name.trim() ||
            !email.trim() ||
            !referencePattern.test(ref) ||
            !verified.every(Boolean)
          }
        >
          登记首次核验
        </Button>
      </fieldset>
    </form>
  );
}
export function RecruitmentGuardianWorkspace() {
  const {
    identity,
    epoch,
    read,
    write,
    runPending,
    beginFormSave,
    commitFormSave,
    hasNewerFormChanges,
  } = useEditor();
  const { markManualDirty, clearManualDirty } = useEditor();
  const query = useQuery({
    queryKey: ["editor", identity.id, epoch, "recruitment-guardian-grants"],
    queryFn: async ({ signal }) => {
      // Check the server's current verifier authorization before displaying any
      // fields. Keep only the exact non-PII status projection and notice version.
      const listing = await read(base, listSchema, { signal });
      const cfg = await read("/api/recruitment/admin/config", configSchema, {
        signal,
      });
      return { ...listing, notice_version: cfg.notice_version };
    },
    staleTime: 0,
    gcTime: 0,
    retry: false,
    refetchOnWindowFocus: false,
  });
  const busyRef = useRef(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ text: string; error: boolean }>();
  const [target, setTarget] = useState<Grant>();
  const [independent, setIndependent] = useState(false);
  const [confirmation, setConfirmation] = useState<string>();
  // One operation key per uncertain approval until it is resolved. Neither the
  // generated token nor applicant details enter the query cache or storage.
  const approvalKeys = useRef(
    new Map<string, { key: string; revision: number }>(),
  );
  const active = queryData(query);
  const issueAttempt = useRef<{ digest: string; key: string } | undefined>(
    undefined,
  );
  const [issueGeneration, setIssueGeneration] = useState(0);
  async function mutate(
    action: () => Promise<void>,
    verify?: (items: Grant[]) => boolean,
  ) {
    if (busyRef.current) return false;
    busyRef.current = true;
    setBusy(true);
    setNotice(undefined);
    try {
      await runPending(async () => {
        await action();
        const refreshed = await query.refetch();
        if (!refreshed.isSuccess || (verify && !verify(refreshed.data.items)))
          throw new Error("核验事项尚待核对");
      });
      setNotice({ text: "操作已受理并重新核对。", error: false });
      return true;
    } catch {
      setNotice({
        text: "无法确认操作结果。请核对真实证据及最新状态，再重试同一操作。",
        error: true,
      });
      return false;
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }
  async function issue(body: object, form: HTMLFormElement) {
    const submitted = beginFormSave(form);
    let issued: Grant | undefined;
    const accepted = await mutate(
      async () => {
        const serialized = JSON.stringify(body);
        const digest = Array.from(
          new Uint8Array(
            await crypto.subtle.digest(
              "SHA-256",
              new TextEncoder().encode(serialized),
            ),
          ),
        ).join(".");
        if (issueAttempt.current && issueAttempt.current.digest !== digest)
          throw new Error("上次核验仍待核对");
        issueAttempt.current ??= { digest, key: crypto.randomUUID() };
        try {
          issued = await read(base, grantSchema, {
            method: "POST",
            headers: { "Idempotency-Key": issueAttempt.current.key },
            body: serialized,
          });
        } catch (error) {
          if (
            error instanceof ApiError &&
            error.status < 500 &&
            error.status !== 409
          )
            issueAttempt.current = undefined;
          throw error;
        }
        if (
          issued.issued_by !== identity.id ||
          issued.verification_reference !==
            (body as { verification_reference?: string }).verification_reference
        )
          throw new Error("提交核验不符");
      },
      (items) =>
        !!issued &&
        items.some(
          (item) =>
            item.grant_id === issued!.grant_id &&
            item.revision >= issued!.revision,
        ),
    );
    if (
      !accepted ||
      hasNewerFormChanges(submitted) ||
      !commitFormSave(submitted)
    )
      return false;
    issueAttempt.current = undefined;
    setIssueGeneration((n) => n + 1);
    return true;
  }
  function closeApproval() {
    if (busyRef.current) return;
    setTarget(undefined);
    setIndependent(false);
  }
  async function approve() {
    if (!target || !independent || busyRef.current || !active) return;
    const grant = target;
    const existing = approvalKeys.current.get(grant.grant_id);
    const pending = existing ?? {
      key: crypto.randomUUID(),
      revision: grant.revision,
    };
    approvalKeys.current.set(grant.grant_id, pending);
    await mutate(
      async () => {
        const response = await read(
          base + "/" + encodeURIComponent(grant.grant_id) + "/approve",
          approvalSchema,
          {
            method: "POST",
            headers: {
              "Idempotency-Key": pending.key,
              "If-Match": `"${pending.revision}"`,
            },
            body: JSON.stringify({
              verification_reference: grant.verification_reference,
              independent_verified: true,
            }),
          },
        );
        approvalKeys.current.delete(grant.grant_id);
        // Wait until the human has explicitly closed the isolated token dialog.
        // It is shown only to the currently authenticated second verifier.
        setTarget(undefined);
        setIndependent(false);
        setConfirmation(response.guardian_confirmation_token);
        markManualDirty();
      },
      (items) =>
        items.some(
          (item) =>
            item.grant_id === grant.grant_id &&
            item.status === "approved" &&
            item.revision > grant.revision,
        ),
    );
  }
  function dismissConfirmation() {
    if (busyRef.current) return;
    setConfirmation(undefined);
    clearManualDirty();
  }
  return (
    <section className="editorial-panel recruitment-admin">
      <h2>监护人实际核验</h2>
      <p>需由两名不同的获准人员实际核验</p>
      <p>
        本区仅供经批准的站内核验人员办理。不由 AI
        推定监护关系，也不自动批准申请。
      </p>
      {notice && <p role={notice.error ? "alert" : "status"}>{notice.text}</p>}
      {query.isPending ? (
        <p role="status">正在核实办理权限…</p>
      ) : !active ? (
        <div>
          <p role="alert">尚无可用的监护核验办理权限或已批准渠道</p>
          <Button
            type="button"
            variant="outline"
            onClick={() => void query.refetch()}
          >
            重新核实
          </Button>
        </div>
      ) : (
        <>
          <InitialVerification
            key={active.notice_version + ":" + issueGeneration}
            noticeVersion={active.notice_version}
            locked={busy || query.isFetching || query.isError}
            submit={issue}
          />
          <div className="recruitment-admin__actions">
            <Button
              type="button"
              variant="outline"
              disabled={busy || query.isFetching}
              onClick={() => void query.refetch()}
            >
              重新读取核验事项
            </Button>
          </div>
          <h3>
            核验事项（{active.items.length} / {active.total}）
          </h3>
          {active.total > active.items.length && (
            <p>
              列表目前由服务端返回最新 {active.items.length}{" "}
              项，不是完整历史台账。
            </p>
          )}
          <div
            className="access-workspace__scroll admin-directory-table"
            role="region"
            aria-label="监护核验事项"
            tabIndex={0}
          >
            <table>
              <thead>
                <tr>
                  <th scope="col">核验编号</th>
                  <th scope="col">依据与方式</th>
                  <th scope="col">首次核验人 / 复核人编号</th>
                  <th scope="col">有效期</th>
                  <th scope="col">状态</th>
                  <th scope="col">操作</th>
                </tr>
              </thead>
              <tbody>
                {active.items.map((grant) => (
                  <tr key={grant.grant_id}>
                    <td>{grant.grant_id}</td>
                    <td>
                      {grant.verification_reference}
                      <br />
                      {methodLabels[grant.verification_method]}
                    </td>
                    <td>
                      {grant.issued_by} / {grant.approved_by ?? "尚未复核"}
                    </td>
                    <td>
                      {new Date(grant.expires_at).toLocaleString("zh-CN")}
                    </td>
                    <td>{labels[grant.status]}</td>
                    <td>
                      <div className="recruitment-admin__actions">
                        {grant.issued_by !== identity.id &&
                          (grant.status === "pending" ||
                            (grant.status === "approved" &&
                              approvalKeys.current.has(grant.grant_id))) && (
                            <Button
                              type="button"
                              variant="outline"
                              disabled={
                                busy || query.isFetching || query.isError
                              }
                              onClick={() => {
                                setTarget(grant);
                                setIndependent(false);
                              }}
                            >
                              独立复核
                            </Button>
                          )}
                        {["pending", "approved", "confirmed"].includes(
                          grant.status,
                        ) && (
                          <Button
                            type="button"
                            variant="outline"
                            disabled={busy || query.isFetching || query.isError}
                            onClick={() => {
                              if (
                                window.confirm(
                                  "确认撤销此核验事项？撤销后不可用于申请。",
                                )
                              )
                                void mutate(
                                  async () => {
                                    await write(
                                      base +
                                        "/" +
                                        encodeURIComponent(grant.grant_id) +
                                        "/revoke",
                                      "POST",
                                      {},
                                      grant.revision,
                                      true,
                                    );
                                    approvalKeys.current.delete(grant.grant_id);
                                  },
                                  (items) =>
                                    items.some(
                                      (item) =>
                                        item.grant_id === grant.grant_id &&
                                        item.status === "revoked" &&
                                        item.revision > grant.revision,
                                    ),
                                );
                            }}
                          >
                            撤销核验
                          </Button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
      {target && (
        <Dialog
          open
          onOpenChange={(open) => {
            if (!open) closeApproval();
          }}
          title="独立核验确认"
        >
          <div className="recruitment-admin__dialog">
            <p>首次核验人编号：{target.issued_by}</p>
            <p>真实证据索引：{target.verification_reference}</p>
            <label className="recruitment-admin__check">
              <Checkbox
                checked={independent}
                disabled={busy}
                onChange={(e) => setIndependent(e.currentTarget.checked)}
              />
              已独立查核同一真实证据，确认监护关系及私有渠道
            </label>
            {notice?.error && <p role="alert">{notice.text}</p>}
            <Button
              type="button"
              disabled={busy || !independent || !active}
              onClick={() => void approve()}
            >
              {busy ? "签发中…" : "确认并签发"}
            </Button>
          </div>
        </Dialog>
      )}
      {confirmation && (
        <Dialog
          open
          onOpenChange={(open) => {
            if (!open) dismissConfirmation();
          }}
          title="私有监护确认凭据"
        >
          <div className="recruitment-admin__dialog">
            <p>
              仅交给已经实际核验的监护人，由其本人阅读说明并确认。不得公开或交给第三方。关闭后本界面不保留凭据。
            </p>
            <label>
              一次性确认凭据
              <Input value={confirmation} readOnly autoComplete="off" />
            </label>
            <Button type="button" onClick={dismissConfirmation} disabled={busy}>
              已安全交接或关闭
            </Button>
          </div>
        </Dialog>
      )}
    </section>
  );
}
