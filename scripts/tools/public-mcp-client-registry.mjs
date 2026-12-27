#!/usr/bin/env node
// Generate/validate the administrator-maintained public client registry.
// Never modifies a deployed environment, opens a registration endpoint or issues credentials.
import { readFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { parseArgs } from "node:util";
import { parsePublicMcpClientRegistry } from "../../worker/src/routes/mcp-public-oauth.js";

function main() {
  const { values, positionals } = parseArgs({
    options: {
      registry: { type: "string" },
      name: { type: "string" },
      callback: { type: "string" },
      "client-id": { type: "string" },
    },
    allowPositionals: true,
    strict: true,
  });
  if (
    positionals.length !== 1 ||
    !["register", "remove", "validate"].includes(positionals[0])
  )
    throw new Error("命令应为 register、remove 或 validate");
  const command = positionals[0];
  const raw = values.registry ? readFileSync(values.registry, "utf8") : "[]";
  const existing = parsePublicMcpClientRegistry(raw);
  if (!existing) throw new Error("现有客户端登记文件无效");
  let list = [...existing.values()].map((c) => ({
    id: c.client,
    name: c.name,
    redirect_uri: c.redirect,
  }));
  if (command === "register") {
    if (!values.name || !values.callback)
      throw new Error("必须提供经核验的 --name 与 --callback");
    // ID is intentionally public; a new random ID prevents accidental reuse.
    const id =
      values["client-id"] || "agent_" + randomBytes(18).toString("hex");
    if (existing.has(id)) throw new Error("该客户端 ID 已登记；禁止覆盖或复用");
    list.push({ id, name: values.name, redirect_uri: values.callback });
  } else if (command === "remove") {
    if (!values["client-id"] || !existing.has(values["client-id"]))
      throw new Error("客户端 ID 不存在");
    if (values.name || values.callback) throw new Error("删除不接受额外字段");
    list = list.filter((c) => c.id !== values["client-id"]);
  } else if (values.name || values.callback || values["client-id"])
    throw new Error("校验不接受额外字段");
  const output = JSON.stringify(list, null, 2);
  if (!parsePublicMcpClientRegistry(output))
    throw new Error(
      "客户端信息无效；需唯一 ID、可识别名称、精确 HTTPS 回调（无 query、fragment、用户名或密码）",
    );
  process.stdout.write(output + "\n");
}

try {
  main();
} catch (error) {
  // No registration callback values, session data, credentials or arbitrary file data in errors.
  process.stderr.write(
    "客户端登记失败：" +
      (error instanceof Error && !("code" in error)
        ? error.message
        : "参数或文件无法读取") +
      "\n",
  );
  process.exitCode = 1;
}
