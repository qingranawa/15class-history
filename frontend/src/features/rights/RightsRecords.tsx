import { useEffect, useRef, useState, type FormEvent } from "react";
import { Link } from "react-router";
import { z } from "zod/mini";
import { Button } from "@/components/ui/button";
import { Checkbox, FormField, Input, Select } from "@/components/ui/controls";
import { useSession } from "@/session/session-context";
import { post, safeError, ticketHref, type RightsNotice } from "./rights-model";

const identitySchema = z.object({
  bound: z.boolean(),
  legal_name: z.nullable(z.string()),
  query_enabled: z.boolean(),
  notice_version: z.string(),
});
const resultSchema = z.object({
  items: z.array(
    z.object({
      id: z.int().check(z.positive()),
      title: z.string(),
      date: z.nullish(z.string()),
      grade: z.string(),
      type: z.string(),
      match_type: z.enum(["verified_character", "own_name_candidate"]),
      detail_url: z.string(),
    }),
  ),
  total: z.int().check(z.nonnegative()),
  page: z.int().check(z.positive()),
  page_size: z.int().check(z.positive()),
});
const terms = ["七上", "七下", "八上", "八下", "九上", "九下"];
const categories = [
  ["zhengshi", "正史"],
  ["waishi", "外史"],
  ["xishi", "戏史"],
] as const;
const categoryLabel = (value: string) =>
  categories.find(([id]) => id === value)?.[1] ?? value;
export function RightsRecords({
  notice,
  inlineManual = false,
}: {
  notice: RightsNotice | null;
  inlineManual?: boolean;
}) {
  const { snapshot, request } = useSession();
  const [identity, setIdentity] = useState<z.infer<
    typeof identitySchema
  > | null>(null);
  const [name, setName] = useState("");
  const [grade, setGrade] = useState("");
  const [category, setCategory] = useState("");
  const [consent, setConsent] = useState(false);
  const [age, setAge] = useState<"" | "self" | "guardian">("");
  const [verifiedVersion, setVerifiedVersion] = useState<string | null>(null);
  const [data, setData] = useState<z.infer<typeof resultSchema> | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const active = useRef<AbortController | null>(null);
  useEffect(() => {
    setIdentity(null);
    setData(null);
    setName("");
    setConsent(false);
    setAge("");
    setVerifiedVersion(null);
    setError("");
    if (!request || !snapshot.identity) return;
    const controller = new AbortController();
    void request("/api/rights/records", identitySchema, {
      signal: controller.signal,
    })
      .then((value) => {
        if (!controller.signal.aborted) {
          // Initial eligibility must never populate or disclose a name.
          setIdentity({ ...value, legal_name: null });
        }
      })
      .catch((failure) => {
        if (!controller.signal.aborted) setError(safeError(failure));
      });
    return () => {
      controller.abort();
      active.current?.abort();
      active.current = null;
    };
  }, [request, snapshot.identity]);
  const eligible = Boolean(
    identity?.bound &&
    identity.query_enabled &&
    notice?.privacy_notice &&
    identity.notice_version === notice.notice_version,
  );
  const verified = Boolean(
    eligible &&
    consent &&
    age === "self" &&
    verifiedVersion === notice?.notice_version,
  );
  async function verifyIdentity() {
    if (
      !eligible ||
      age !== "self" ||
      !consent ||
      !identity ||
      !request ||
      active.current
    )
      return;
    const controller = new AbortController();
    active.current = controller;
    setBusy(true);
    setError("");
    try {
      const result = await request(
        "/api/rights/records/identity",
        identitySchema,
        {
          ...post({
            age_confirmed_14_plus: true,
            consent: true,
            notice_version: identity.notice_version,
          }),
          signal: controller.signal,
        },
      );
      if (controller.signal.aborted) return;
      if (
        !result.bound ||
        !result.query_enabled ||
        result.notice_version !== identity.notice_version ||
        !result.legal_name?.trim()
      )
        throw new Error("identity not verified");
      setName(result.legal_name);
      setVerifiedVersion(result.notice_version);
    } catch (failure) {
      if (!controller.signal.aborted) setError(safeError(failure));
    } finally {
      if (active.current === controller) {
        active.current = null;
        setBusy(false);
      }
    }
  }
  async function query(page = 1) {
    if (!verified || !request || !identity || active.current) return;
    if (!name.trim()) {
      setError("请填写本人姓名。");
      return;
    }
    const controller = new AbortController();
    active.current = controller;
    setBusy(true);
    setError("");
    setData(null);
    try {
      const result = await request("/api/rights/records/query", resultSchema, {
        ...post({
          name: name.trim(),
          page,
          page_size: 20,
          grade,
          type: category,
          consent: true,
          age_confirmed_14_plus: true,
          notice_version: identity.notice_version,
        }),
        signal: controller.signal,
      });
      if (!controller.signal.aborted) setData(result);
    } catch (failure) {
      if (!controller.signal.aborted) setError(safeError(failure));
    } finally {
      if (active.current === controller) {
        active.current = null;
        setBusy(false);
      }
    }
  }
  const clearResults = () => {
    setData(null);
    active.current?.abort();
    active.current = null;
    setBusy(false);
  };
  function chooseAge(value: "self" | "guardian") {
    clearResults();
    setAge(value);
    setConsent(false);
    setVerifiedVersion(null);
    setName("");
    setError("");
  }
  useEffect(() => {
    setName("");
    setConsent(false);
    setAge("");
    setVerifiedVersion(null);
    setData(null);
    active.current?.abort();
    active.current = null;
    setBusy(false);
  }, [notice?.notice_version]);
  const ordered = data
    ? [...data.items].sort(
        (a, b) =>
          terms.indexOf(a.grade) - terms.indexOf(b.grade) ||
          a.grade.localeCompare(b.grade) ||
          a.type.localeCompare(b.type) ||
          (b.date ?? "").localeCompare(a.date ?? "") ||
          a.id - b.id,
      )
    : [];
  const unique = [...new Map(ordered.map((item) => [item.id, item])).values()];
  return (
    <>
      <section className="rights-form">
        <h2>本人身份核验与自动查询</h2>
        {!snapshot.identity ? (
          <p>
            请先{" "}
            <Link className="text-link" to="/login">
              登录
            </Link>{" "}
            已绑定班级名册的账户。无法完成绑定时，仍可通过下方人工核查行使权利。
          </p>
        ) : identity && !identity.bound ? (
          <p role="status">
            当前账户未通过本人名册绑定核验。不会仅凭姓名公开其他人的史事。可通过人工核查办理。
          </p>
        ) : identity && !eligible ? (
          <p role="status">
            自动查询的正式隐私告知或本人权限配置尚未满足，当前不会接收姓名查询。
          </p>
        ) : !identity && !error ? (
          <p role="status">正在核验本人名册身份。</p>
        ) : null}
        {eligible && (
          <div className="rights-fields">
            <p>
              本人姓名仅在年满14周岁并确认当前个人信息处理说明后读取。此项仅为自动查询的数据保护要求，不限制入史者的权利。
            </p>
            <div
              className="rights-actions"
              role="group"
              aria-label="本人查询核验方式"
            >
              <Button
                type="button"
                variant="outline"
                aria-pressed={age === "self"}
                onClick={() => chooseAge("self")}
              >
                本人已满14周岁
              </Button>
              <Button
                type="button"
                variant="outline"
                aria-pressed={age === "guardian"}
                onClick={() => chooseAge("guardian")}
              >
                未满14周岁或无法确认
              </Button>
            </div>
            {age === "guardian" && (
              <p role="status">
                此处不读取或收集你的姓名。仍可通过下方人工核查工单，按真实监护同意核验流程办理；
                <Link to="/rights/guardian">监护人独立确认入口</Link>。
              </p>
            )}
            {age === "self" && (
              <>
                <details className="rights-notice-disclosure">
                  <summary>个人信息处理说明</summary>
                  <p>{notice?.privacy_notice}</p>
                </details>
                <label className="rights-consent">
                  <Checkbox
                    checked={consent}
                    onChange={(event) => {
                      clearResults();
                      setConsent(event.currentTarget.checked);
                      if (!event.currentTarget.checked) {
                        setVerifiedVersion(null);
                        setName("");
                      }
                    }}
                  />
                  已阅读并同意本次本人查询的个人信息处理说明
                </label>
                {!verified && (
                  <Button
                    type="button"
                    className="rights-primary"
                    disabled={!consent || busy}
                    onClick={() => void verifyIdentity()}
                  >
                    {busy ? "正在核验…" : "确认并读取本人姓名"}
                  </Button>
                )}
              </>
            )}
          </div>
        )}
        {verified && (
          <form
            className="rights-fields"
            onSubmit={(event: FormEvent) => {
              event.preventDefault();
              void query();
            }}
          >
            <FormField
              label="本人姓名 *"
              hint="自动填写已核验的本人姓名，只能查询本人；服务器会再次核验绑定身份。"
            >
              <Input
                required
                value={name}
                maxLength={128}
                autoComplete="off"
                onChange={(e) => {
                  clearResults();
                  setName(e.currentTarget.value);
                }}
              />
            </FormField>
            <div className="rights-query-filters">
              <FormField label="学期">
                <Select
                  value={grade}
                  onChange={(e) => {
                    clearResults();
                    setGrade(e.currentTarget.value);
                  }}
                >
                  <option value="">全部学期</option>
                  {terms.map((value) => (
                    <option key={value}>{value}</option>
                  ))}
                </Select>
              </FormField>
              <FormField label="栏目">
                <Select
                  value={category}
                  onChange={(e) => {
                    clearResults();
                    setCategory(e.currentTarget.value);
                  }}
                >
                  <option value="">全部栏目</option>
                  {categories.map(([id, label]) => (
                    <option value={id} key={id}>
                      {label}
                    </option>
                  ))}
                </Select>
              </FormField>
            </div>
            <Button
              className="rights-primary"
              type="submit"
              disabled={busy || !consent}
            >
              {busy ? "正在核查授权范围…" : "查询涉及本人的史事"}
            </Button>
          </form>
        )}
        {error && (
          <p role="alert" className="rights-error">
            {error}
          </p>
        )}
      </section>
      {data && (
        <section className="rights-form" aria-labelledby="record-results">
          <h2 id="record-results">本人史事查询结果</h2>
          <p>
            授权范围内查询到 {data.total}{" "}
            条记录；姓名候选仅为线索，不能认定为同一人。自动查询不代表全面人工核查结论。
          </p>
          {!unique.length ? (
            <p>当前条件下未找到可查阅记录。</p>
          ) : (
            <ul className="rights-case-list">
              {unique.map((item) => (
                <li key={item.id}>
                  <div>
                    <strong>{item.title}</strong>
                    <p>
                      {item.grade} · {categoryLabel(item.type)} ·{" "}
                      {item.date || "日期未登记"}
                    </p>
                    <p>
                      {item.match_type === "verified_character"
                        ? "已核验人物关联"
                        : "本人姓名候选（待人工核查）"}
                    </p>
                  </div>
                  <Button asChild variant="outline">
                    <Link to={`/records/${item.id}`}>查看获准详情</Link>
                  </Button>
                </li>
              ))}
            </ul>
          )}
          {data.total > data.page_size && (
            <nav className="rights-actions" aria-label="查询结果分页">
              <Button
                variant="outline"
                disabled={busy || data.page <= 1}
                onClick={() => void query(data.page - 1)}
              >
                上一页
              </Button>
              <span>第 {data.page} 页</span>
              <Button
                variant="outline"
                disabled={busy || data.page * data.page_size >= data.total}
                onClick={() => void query(data.page + 1)}
              >
                下一页
              </Button>
            </nav>
          )}
        </section>
      )}
      {!inlineManual && (
        <section className="rights-form">
          <h2>申请委员会详细核查</h2>
          <p>
            自动查询可能存在遗漏。无论是否有账户、是否绑定名册，都可提出人工核查工单；委员会按宪章核查，并在合法的授权范围提供清单。
          </p>
          <Button asChild variant="outline">
            <Link to={ticketHref("record_access")}>申请委员会详细核查</Link>
          </Button>
        </section>
      )}
    </>
  );
}
