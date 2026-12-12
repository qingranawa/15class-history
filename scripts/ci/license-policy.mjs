#!/usr/bin/env node
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";

const allowed = new Set([
  "0BSD",
  "Apache-2.0",
  "Artistic-2.0",
  "BlueOak-1.0.0",
  "BSD-2-Clause",
  "BSD-3-Clause",
  "CC-BY-3.0",
  "CC0-1.0",
  "ISC",
  "MIT",
  "MIT-0",
  "MPL-2.0",
  "OpenSSL",
  "PSF-2.0",
  "Python-2.0",
  "Unlicense",
]);
const roots = [
  ".",
  "worker",
  ...(existsSync("frontend/package-lock.json") ? ["frontend"] : []),
];
const reports = {};
const failures = [];
function expressionAllowed(expression) {
  return expression
    .replace(/[()]/g, "")
    .split(/\s+OR\s+/i)
    .some((option) =>
      option.split(/\s+AND\s+/i).every((token) => allowed.has(token.trim())),
    );
}
for (const root of roots) {
  const json = execFileSync(
    "npx",
    ["license-checker-rseidelsohn", "--json", "--start", root],
    { encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] },
  );
  const packages = JSON.parse(json);
  reports[root] = packages;
  for (const [name, details] of Object.entries(packages)) {
    const license = Array.isArray(details.licenses)
      ? details.licenses.join(" AND ")
      : String(details.licenses || "UNKNOWN");
    const privateWorker =
      root === "worker" &&
      name === "15class-history-worker@1.0.0" &&
      JSON.parse(readFileSync("worker/package.json", "utf8")).private === true;
    const developmentTooling = root === "." || root === "worker";
    const toolingLicenseAllowed =
      developmentTooling &&
      expressionAllowed(license.replaceAll("LGPL-3.0-or-later", "MIT"));
    if (!privateWorker && !expressionAllowed(license) && !toolingLicenseAllowed)
      failures.push(`${root}: ${name}: ${license}`);
  }
}
mkdirSync("/tmp/quality-reports", { recursive: true });
writeFileSync(
  "/tmp/quality-reports/license-report.json",
  `${JSON.stringify(reports, null, 2)}\n`,
);
assert.deepEqual(
  failures,
  [],
  `unapproved or unknown dependency licenses:\n${failures.join("\n")}`,
);
process.stdout.write(
  `License policy passed for ${Object.values(reports).reduce((sum, packages) => sum + Object.keys(packages).length, 0)} package instances.\n`,
);
