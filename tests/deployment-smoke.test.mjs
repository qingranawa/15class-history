import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { spawn } from "node:child_process";

test("deployment smoke only sends GET and verifies both release versions", async () => {
  const methods = [];
  const server = createServer((request, response) => {
    methods.push(request.method);
    if (request.url === "/VERSION.txt") {
      response.writeHead(200, { "content-type": "text/plain" });
      response.end("synthetic-release\n");
    } else if (request.url === "/api/health") {
      response.writeHead(200, { "content-type": "application/json" });
      response.end(
        JSON.stringify({ status: "ok", version: "synthetic-release" }),
      );
    } else {
      response.writeHead(200);
      response.end("synthetic Pages fixture");
    }
  });
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address();
  const base = `http://127.0.0.1:${address.port}`;
  const run = (version) =>
    new Promise((resolve, reject) => {
      const child = spawn(
        process.execPath,
        ["scripts/ci/deployment-smoke.mjs"],
        {
          cwd: process.cwd(),
          env: {
            ...process.env,
            PAGES_URL: base,
            API_URL: base,
            EXPECTED_VERSION: version,
          },
          stdio: ["ignore", "pipe", "pipe"],
        },
      );
      let stdout = "";
      let stderr = "";
      child.stdout.setEncoding("utf8").on("data", (chunk) => (stdout += chunk));
      child.stderr.setEncoding("utf8").on("data", (chunk) => (stderr += chunk));
      child.once("error", reject);
      child.once("close", (status) => resolve({ status, stdout, stderr }));
    });
  try {
    const passed = await run("synthetic-release");
    assert.equal(passed.status, 0, passed.stderr);
    assert.match(passed.stdout, /No write requests were sent/);
    assert.ok(methods.length >= 3);
    assert.ok(methods.every((method) => method === "GET"));

    const failed = await run("different-release");
    assert.notEqual(failed.status, 0);
    assert.match(failed.stderr, /does not match/);
    assert.ok(methods.every((method) => method === "GET"));
  } finally {
    await new Promise((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    );
  }
});
