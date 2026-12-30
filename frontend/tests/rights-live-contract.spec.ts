import { expect, test } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { pathToFileURL, fileURLToPath } from "node:url";
import path from "node:path";

// The default is this repository's real Worker. During independent worktree
// development the same isolated contract can be exercised against an explicitly
// selected sibling backend source. All data and credentials below are synthetic.
const source =
  process.env.RIGHTS_BROWSER_CONTRACT_ROOT ??
  fileURLToPath(new URL("../../", import.meta.url));
const moduleURL = (relative: string) =>
  pathToFileURL(path.join(source, relative)).href;

test("browser and real Worker enforce independent guardian consent, receipt, attachment and revocation", async ({
  browser,
  baseURL,
}) => {
  test.setTimeout(90_000);
  const { IsolatedD1 } = await import(
    moduleURL("tests/helpers/d1-adapter.mjs")
  );
  const { signJWT } = await import(moduleURL("worker/src/utils.js"));
  const app = (await import(moduleURL("worker/src/index.js"))).default;
  const db = new IsolatedD1();
  db.database.exec(
    await readFile(path.join(source, "worker/schema.sql"), "utf8"),
  );
  const insert = db.database.prepare(
    "INSERT INTO users (id,username,password_hash,role) VALUES (?,?,?,?)",
  );
  for (const [id, role] of [
    [1, "Chairperson"],
    [2, "user"],
    [3, "SupervisorGeneral"],
    [4, "ExecutiveDeputyChair"],
  ])
    insert.run(id, `synthetic-${id}`, "synthetic-password-hash", role);
  db.database
    .prepare(
      "INSERT INTO records(id,title,grade,content,author_id,status) VALUES(12,'synthetic record','八上','synthetic original',1,'approved')",
    )
    .run();
  db.database
    .prepare(
      "INSERT INTO record_versions(record_id,name,body,is_original) VALUES (12,'synthetic original','synthetic original',1)",
    )
    .run();

  const digest = (text: string) =>
    createHash("sha256").update(text).digest("hex");
  const secret = "synthetic-browser-contract-only";
  const contact = "synthetic verified channel";
  const approved = {
    notice_version: "synthetic-browser-contract-v1",
    privacy_notice:
      "Synthetic reviewed notice: purpose includes necessary supplements.",
    retention_days: 30,
    allowed_handler_ids: [1, 3, 4],
    conflict_screener_ids: [3],
    approved_policy_reference: "synthetic-only decision",
    anonymous_submission_enabled: true,
    guardian_consent_enabled: true,
    guardian_verifier_ids: [1, 3],
  };
  const env = {
    DB: db,
    JWT_SECRET: secret,
    RIGHTS_DATA_KEY: randomBytes(32).toString("hex"),
    RIGHTS_ACCEPTANCE_ENABLED: "true",
    RIGHTS_PRIVACY_APPROVED: "true",
    RIGHTS_RECUSAL_POLICY_APPROVED: "true",
    RIGHTS_NOTIFICATION_CHANNEL_APPROVED: "true",
    RIGHTS_GUARDIAN_POLICY_APPROVED: "true",
    RIGHTS_CONTACT_APPROVED: "true",
    RIGHTS_POLICY_SHA256: digest(JSON.stringify(approved)),
    RIGHTS_CONTACT_SHA256: digest(contact),
  };
  const syntheticOrigin = "https://synthetic.example";
  const tokens = {
    1: await signJWT({ userId: 1 }, secret),
    3: await signJWT({ userId: 3 }, secret),
  };
  async function admin(
    method: string,
    route: string,
    user: 1 | 3,
    body: object,
    revision?: number,
  ) {
    const headers = new Headers({
      Authorization: "Bearer " + tokens[user],
      "CF-Connecting-IP": "192.0.2.5",
      "Content-Type": "application/json",
      "Idempotency-Key": randomUUID(),
    });
    if (revision !== undefined) headers.set("If-Match", `"${revision}"`);
    return app.fetch(
      new Request(syntheticOrigin + route, {
        method,
        headers,
        body: JSON.stringify(body),
      }),
      env,
      {},
    );
  }
  const context = await browser.newContext({
    viewport: { width: 390, height: 900 },
  });
  try {
    const configured = await admin(
      "PUT",
      "/api/rights/admin/config",
      1,
      { ...approved, requested_open: true, confirmed_contact: contact },
      1,
    );
    expect(configured.status).toBe(200);
    await context.route("**/api/**", async (route) => {
      const req = route.request();
      const url = new URL(req.url());
      if (!url.pathname.startsWith("/api/rights"))
        return route.fulfill({ status: 401, json: {} });
      const headers = new Headers({ "CF-Connecting-IP": "192.0.2.6" });
      for (const [key, value] of Object.entries(req.headers())) {
        if (
          [
            "content-type",
            "authorization",
            "idempotency-key",
            "if-match",
          ].includes(key)
        )
          headers.set(key, value);
      }
      // Translate the isolated loopback browser's origin to the equally isolated
      // synthetic Worker origin. No request is dispatched over external network.
      if (req.method() !== "GET") headers.set("Origin", syntheticOrigin);
      const body = req.postData();
      const response = await app.fetch(
        new Request(syntheticOrigin + url.pathname + url.search, {
          method: req.method(),
          headers,
          ...(body === null ? {} : { body }),
        }),
        env,
        {},
      );
      await route.fulfill({
        status: response.status,
        contentType: response.headers.get("Content-Type") ?? "application/json",
        body: Buffer.from(await response.arrayBuffer()),
      });
    });

    const applicant = await context.newPage();
    await applicant.goto(
      baseURL + "/rights?tab=apply&type=record_access&record=12",
    );
    const a = applicant.getByRole("main");
    await a.getByRole("button", { name: /未满14周岁/ }).click();
    await expect(a.locator('textarea,input[type="file"]')).toHaveCount(0);
    await a.getByRole("button", { name: "生成核验承诺码" }).click();
    const commitment = await a
      .getByLabel("本事项承诺码（仅交核验人员）")
      .inputValue();
    expect(commitment).toMatch(/^[a-f0-9]{64}$/);
    expect(
      db.database.prepare("SELECT count(*) AS n FROM rights_cases").get().n,
    ).toBe(0);
    const issued = await admin(
      "POST",
      "/api/rights/admin/guardian-consents",
      1,
      {
        type: "record_access",
        notice_version: approved.notice_version,
        receipt_commitment: commitment,
        guardian_relationship_verified: true,
        guardian_consent_verified: true,
        verification_reference: "synthetic first verification",
      },
    );
    expect(issued.status).toBe(201);
    const { consent_id } = await issued.json();
    const approveRoute = `/api/rights/admin/guardian-consents/${consent_id}/approve`;
    const proof = {
      independent_verification_confirmed: true,
      verification_reference: "synthetic independent corroboration",
    };
    expect((await admin("PUT", approveRoute, 1, proof)).status).toBe(409);
    const reviewed = await admin("PUT", approveRoute, 3, proof);
    expect(reviewed.status).toBe(200);
    const { guardian_confirmation_token } = await reviewed.json();

    const guardian = await context.newPage();
    await guardian.goto(baseURL + "/rights/guardian/confirm");
    const g = guardian.getByRole("main");
    await g.getByText("监护人本人确认（已获独立核验的确认凭证）").click();
    await g.getByLabel("监护同意核验事项标识").fill(consent_id);
    await g.getByLabel("监护人本人确认凭证").fill(guardian_confirmation_token);
    await g.getByLabel("本事项承诺码", { exact: true }).fill(commitment);
    await g.getByRole("button", { name: "核验并查看本事项用途" }).click();
    await expect(g.getByText(/本事项用途：查询涉及本人的史事/)).toBeVisible();
    await expect(
      g.getByRole("button", { name: "由监护人本人确认同意" }),
    ).toBeDisabled();
    await g.getByLabel(/我作为已核验的监护人本人/).check();
    await g.getByRole("button", { name: "由监护人本人确认同意" }).click();
    await expect(g.getByText(/监护同意已登记，提交票已获得/)).toBeVisible();
    const ticket = await g.getByLabel("本事项监护同意提交票").inputValue();

    await a.getByLabel("监护同意一次性票据").fill(ticket);
    await a.getByRole("button", { name: "核验监护同意票据" }).click();
    await expect(a.getByText(/监护同意票据已通过实际核验/)).toBeVisible();
    await a.getByLabel("查阅或核查范围（选填）").fill("synthetic-only scope");
    await a.locator('input[type="file"]').setInputFiles({
      name: "synthetic.txt",
      mimeType: "text/plain",
      buffer: Buffer.from("synthetic evidence"),
    });
    await a.getByLabel("已阅读个人信息处理说明").check();
    await a.getByRole("button", { name: "提交工单" }).click();
    await expect(a.getByRole("heading", { name: "工单已登记" })).toBeVisible();
    const row = db.database.prepare("SELECT case_id FROM rights_cases").get();
    expect(row.case_id).toMatch(/^QR-/);
    const receipt = await a.getByLabel("安全查询凭证").inputValue();
    expect(digest(receipt)).toBe(commitment);
    await a.getByRole("button", { name: "查询本工单" }).click();
    const tracking = applicant.getByRole("main");
    await tracking.getByLabel("工单编号", { exact: true }).fill(row.case_id);
    await tracking.getByLabel("安全查询凭证").fill(receipt);
    await tracking.getByRole("button", { name: "查询办理进度" }).click();
    await expect(
      tracking.getByRole("heading", { name: "工单详情" }),
    ).toBeVisible();
    await expect(tracking.getByText("synthetic-only scope")).toBeVisible();
    await expect(tracking.getByText("synthetic.txt")).toBeVisible();
    const downloading = applicant.waitForEvent("download");
    await tracking.getByRole("button", { name: "下载", exact: true }).click();
    const download = await downloading;
    expect(download.suggestedFilename()).toBe("synthetic.txt");
    expect(await readFile((await download.path())!, "utf8")).toBe(
      "synthetic evidence",
    );

    await tracking.getByLabel("补充说明（选填）").fill("synthetic supplement");
    await tracking.getByRole("button", { name: "提交补充材料" }).click();
    await expect(
      tracking.getByText("补充材料已登记。", { exact: true }),
    ).toBeVisible();
    await g.getByRole("link", { name: "监护人撤销同意", exact: true }).click();
    await expect(guardian).toHaveURL(/\/rights\/ticket\/withdraw-consent$/);
    await g.getByLabel("撤销事项标识").fill(consent_id);
    await g
      .getByLabel("用于撤销的原监护确认凭证")
      .fill(guardian_confirmation_token);
    await g.getByLabel("撤销事项承诺码").fill(commitment);
    await g.getByLabel(/我确认撤销本人/).check();
    await g.getByRole("button", { name: "确认撤销监护同意" }).click();
    await expect(g.getByText(/监护同意已实际撤销/)).toBeVisible();
    await tracking.getByRole("button", { name: "查询办理进度" }).click();
    await expect(tracking.getByText(/原监护同意已失效/)).toBeVisible();
    await expect(tracking.getByLabel("补充说明（选填）")).toHaveCount(0);
    await tracking.getByRole("button", { name: "撤回事项" }).click();
    await tracking.getByRole("button", { name: "确认撤回" }).click();
    await expect(
      tracking.getByText("事项已撤回。", { exact: true }),
    ).toBeVisible();
    expect(
      db.database.prepare("SELECT status FROM rights_cases").get().status,
    ).toBe("withdrawn");
    expect(
      JSON.stringify(
        db.database.prepare("SELECT * FROM rights_guardian_consents").all(),
      ),
    ).not.toContain(receipt);
  } finally {
    await context.close();
    db.close();
  }
});
