import { createServer } from "node:http";
import { readFileSync } from "node:fs";
import { webcrypto } from "node:crypto";
import { pathToFileURL } from "node:url";
import { IsolatedD1 } from "../helpers/d1-adapter.mjs";
import worker from "../../worker/src/index.js";
import { signJWT } from "../../worker/src/utils.js";

globalThis.crypto ??= webcrypto;

// 仅监听回环地址，所有账户和史事均为合成数据。
export async function startAdminRecordFixture(
  port = 0,
  materialAttachments = false,
  { separatedPublicationRoles = [] } = {},
) {
  const db = new IsolatedD1();
  const secret = "local-synthetic-admin-record-fixture";
  db.database.exec(
    readFileSync(new URL("../../worker/schema.sql", import.meta.url), "utf8"),
  );
  db.database
    .exec(`INSERT INTO users (id,username,password_hash,role,access_level) VALUES
    (1,'合成委员','test','ExecutiveDeputyChair',1),(2,'合成读者','test','user',5),
    (3,'合成监制','test','SupervisorGeneral',1);
    INSERT INTO characters (id,name) VALUES (1,'合成人物甲'),(2,'合成人物乙');
    INSERT INTO records (id,title,grade,content,honorific,notes,date,type,status,access_level,author_id,related_character_ids)
      VALUES (10,'合成已发布史事','八上','合成正文','合成史评','合成史料','2026-04-02','zhengshi','approved',5,3,'[1]'),
        (11,'合成草稿','七下','草稿正文','','','','waishi','draft',0,3,NULL),
        (12,'合成待审','九上','待审正文','','','','xishi','pending_review',0,3,NULL);
    INSERT INTO record_versions (record_id,name,body,notes,commentary,access_level,status,is_original)
      SELECT id,'原文',content,notes,honorific,access_level,CASE WHEN status='approved' THEN 'published' ELSE 'draft' END,1 FROM records;`);
  const tokens = await Promise.all(
    [1, 2, 3].map((userId) => signJWT({ userId }, secret)),
  );
  const env = {
    DB: db,
    JWT_SECRET: secret,
    ALLOW_RESTRICTED_RECORD_ACCESS: "true",
    PUBLIC_ARTIFACT_RELEASE_APPROVED: "true",
    ...(separatedPublicationRoles.length
      ? {
          EDITORIAL_PUBLICATION_SEPARATED: "true",
          EDITORIAL_PUBLICATION_POLICY_REFERENCE:
            "SYNTHETIC test authorization only",
          EDITORIAL_PUBLICATION_ROLES: JSON.stringify(
            separatedPublicationRoles,
          ),
        }
      : {}),
    ...(materialAttachments
      ? {
          MATERIAL_ATTACHMENT_UPLOAD_ENABLED: "true",
          MATERIAL_ATTACHMENT_POLICY_APPROVED: "true",
          MATERIAL_ATTACHMENT_RETENTION_APPROVED: "true",
          MATERIAL_ATTACHMENT_MAX_GLOBAL_BYTES: "65536",
          MATERIAL_ATTACHMENT_POLICY_REFERENCE: "isolated-test-only",
          MATERIAL_ATTACHMENT_DATA_KEY: "7a".repeat(32),
          MATERIAL_ATTACHMENT_MAX_BYTES: "1024",
          MATERIAL_ATTACHMENT_MAX_TOTAL_BYTES: "4096",
          MATERIAL_ATTACHMENT_RETENTION_DAYS: "5",
        }
      : {}),
  };
  const server = createServer(async (incoming, outgoing) => {
    try {
      const url = new URL(incoming.url, "http://127.0.0.1");
      if (url.pathname === "/api/__test__/session") {
        const index = Number(url.searchParams.get("user") || 1) - 1;
        if (!tokens[index]) {
          outgoing.writeHead(400).end();
          return;
        }
        outgoing.writeHead(200, {
          "Content-Type": "text/html; charset=utf-8",
          "Cache-Control": "no-store",
        });
        outgoing.end(
          `<!doctype html><script>localStorage.setItem("admin_token",${JSON.stringify(tokens[index])});location.replace("/admin.html?tab=records");</script>`,
        );
        return;
      }
      const chunks = [];
      for await (const chunk of incoming) chunks.push(chunk);
      const request = new Request(url, {
        method: incoming.method,
        headers: incoming.headers,
        ...(["GET", "HEAD"].includes(incoming.method)
          ? {}
          : { body: Buffer.concat(chunks) }),
      });
      const response = await worker.fetch(request, env);
      outgoing.writeHead(response.status, Object.fromEntries(response.headers));
      outgoing.end(Buffer.from(await response.arrayBuffer()));
    } catch (error) {
      outgoing.writeHead(500, { "Content-Type": "application/json" });
      outgoing.end(JSON.stringify({ error: String(error) }));
    }
  });
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", resolve);
  });
  const address = server.address();
  return {
    url: `http://127.0.0.1:${address.port}`,
    tokens,
    db,
    close: () =>
      new Promise((resolve) =>
        server.close(() => {
          db.close();
          resolve();
        }),
      ),
  };
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  await startAdminRecordFixture(Number(process.argv[2] || 4189));
  process.stdout.write("本地合成史事测试服务已启动\n");
}
