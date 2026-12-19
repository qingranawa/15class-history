#!/usr/bin/env node
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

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
// 按包名、版本及声明精确批准 EmbedPDF 随附的字体和印章资源。
// 字体许可见包内 NOTICE.md 和 licenses，印章许可见包内 LICENSE。
const reviewedPackages = new Map([
  ["@embedpdf/default-signature-fonts@1.0.1", "(Apache-2.0 AND OFL-1.1)"],
  ["@embedpdf/default-stamps@1.0.0", "Apache-2.0*"],
]);
const roots = [
  ".",
  "worker",
  ...(existsSync("frontend/package-lock.json") ? ["frontend"] : []),
];
const reports = {};
const failures = [];
const privatePackages = new Set();
for (const root of roots) {
  const manifest = JSON.parse(
    readFileSync(
      root === "." ? "package.json" : `${root}/package.json`,
      "utf8",
    ),
  );
  if (manifest.private === true)
    privatePackages.add(`${root}:${manifest.name}@${manifest.version}`);
}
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
    {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "inherit"],
      shell: process.platform === "win32",
    },
  );
  const packages = JSON.parse(json);
  reports[root] = packages;
  for (const [name, details] of Object.entries(packages)) {
    const license = Array.isArray(details.licenses)
      ? details.licenses.join(" AND ")
      : String(details.licenses || "UNKNOWN");
    const ownPrivatePackage = privatePackages.has(`${root}:${name}`);
    const reviewedPackage = reviewedPackages.get(name) === license;
    const developmentTooling = root === "." || root === "worker";
    const toolingLicenseAllowed =
      developmentTooling &&
      expressionAllowed(license.replaceAll("LGPL-3.0-or-later", "MIT"));
    if (
      !ownPrivatePackage &&
      !reviewedPackage &&
      !expressionAllowed(license) &&
      !toolingLicenseAllowed
    )
      failures.push(`${root}: ${name}: ${license}`);
  }
}
const reportDir = join(tmpdir(), "quality-reports");
mkdirSync(reportDir, { recursive: true });
writeFileSync(
  join(reportDir, "license-report.json"),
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
