#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const CODE_PATH =
  /^(?:history\/|frontend\/|worker\/|functions\/|scripts\/|tests\/|\.github\/|docs\/qa\/|eslint\.config\.|\.htmlvalidate|\.stylelintrc|package\.json$|package-lock\.json$|AGENTS\.md$|CLAUDE\.md$)/;
const DATABASE_PATH = /(?:^|\/)(?:schema|migration[^/]*|seed)[^/]*\.sql$/i;
const LOCK_PATH =
  /(?:^|\/)(?:package-lock\.json|npm-shrinkwrap\.json|pnpm-lock\.yaml|yarn\.lock|bun\.lockb?)$/;
const ALL_REACT_PAGES = [
  "home",
  "guide",
  "contribute",
  "joinus",
  "login",
  "account",
  "submit",
  "admin",
  "editorial",
  "principle",
];
const LEGACY_HTML_PAGE = {
  "index.html": "home",
  "guide.html": "guide",
  "contribute.html": "contribute",
  "joinus.html": "joinus",
  "login.html": "login",
  "account.html": "account",
  "submit.html": "submit",
  "admin.html": "admin",
  "editorial.html": "editorial",
  "disclaimer.html": "principle",
};

export function analyzePaths(paths) {
  const files = [
    ...new Set(
      paths.map((path) => path.replace(/^\.\//, "").replaceAll("\\", "/")),
    ),
  ].sort();
  const docsOnly =
    files.length > 0 &&
    files.every(
      (path) =>
        !path.startsWith("docs/qa/") &&
        (path.startsWith("docs/") ||
          (path.endsWith(".md") &&
            !path.startsWith(".github/") &&
            !["AGENTS.md", "CLAUDE.md"].includes(path))),
    );
  const plan = {
    changedFiles: files,
    docsOnly,
    frontend: false,
    backend: false,
    database: false,
    authorization: false,
    mcp: false,
    dependencies: false,
    infrastructure: false,
    risk: "low",
    riskReasons: [],
    l1Frontend: false,
    l1Backend: false,
    l2Required: false,
    frontendPages: [],
    scopeClasses: [],
  };

  if (!docsOnly) {
    for (const path of files) {
      if (/^history\//.test(path) || /^frontend\//.test(path))
        plan.frontend = true;
      if (
        /^frontend\//.test(path) ||
        /^tests\//.test(path) ||
        /^scripts\//.test(path) ||
        /^\.github\//.test(path) ||
        /^docs\/qa\//.test(path)
      ) {
        plan.frontendPages = [...ALL_REACT_PAGES];
      } else if (/^history\/[^/]+\.html$/.test(path)) {
        const page = LEGACY_HTML_PAGE[path.split("/").at(-1)];
        if (page) plan.frontendPages.push(page);
      } else if (/^history\//.test(path)) {
        plan.frontendPages = [...ALL_REACT_PAGES];
      }
      if (/^(?:worker\/|functions\/)/.test(path)) plan.backend = true;
      if (DATABASE_PATH.test(path)) {
        plan.database = true;
        plan.backend = true;
        plan.riskReasons.push("database schema or migration");
      }
      if (
        /authorization|auth|middleware|permission|role|credential|roster/i.test(
          path,
        )
      ) {
        plan.authorization = true;
        plan.riskReasons.push("authorization boundary");
      }
      if (/mcp|plugin-credential/i.test(path)) {
        plan.mcp = true;
        plan.backend = true;
        plan.riskReasons.push("MCP or plugin contract");
      }
      if (LOCK_PATH.test(path) || /(?:^|\/)package\.json$/.test(path)) {
        plan.dependencies = true;
        plan.frontend = true;
        plan.backend = true;
        plan.riskReasons.push("dependency manifest or lockfile");
      }
      if (
        /^\.github\//.test(path) ||
        /^scripts\/ci\//.test(path) ||
        /^docs\/qa\//.test(path) ||
        /^(?:eslint\.config\.|\.htmlvalidate|\.stylelintrc)/.test(path)
      ) {
        plan.infrastructure = true;
        plan.riskReasons.push("quality infrastructure or shared tooling");
      }
      if (
        /^tests\//.test(path) ||
        /^scripts\//.test(path) ||
        /^\.github\//.test(path) ||
        /^docs\/qa\//.test(path) ||
        /^functions\//.test(path)
      ) {
        plan.frontend = true;
        plan.backend = true;
      }
      if (
        CODE_PATH.test(path) &&
        !/^(?:history\/|frontend\/|worker\/|functions\/|scripts\/|tests\/|\.github\/)/.test(
          path,
        )
      ) {
        plan.frontend = true;
        plan.backend = true;
        plan.infrastructure = true;
        plan.riskReasons.push("root-level shared configuration");
      }
      if (!path.startsWith("docs/") && !CODE_PATH.test(path)) {
        plan.frontend = true;
        plan.backend = true;
        plan.infrastructure = true;
        plan.riskReasons.push(`unclassified path: ${path}`);
      }
    }
  }

  plan.riskReasons = [...new Set(plan.riskReasons)];
  plan.frontendPages = plan.frontend
    ? plan.frontendPages.length
      ? [...new Set(plan.frontendPages)].sort()
      : [...ALL_REACT_PAGES]
    : [];
  plan.risk = plan.riskReasons.some((reason) =>
    /database|authorization|MCP|dependency|unclassified/.test(reason),
  )
    ? "high"
    : plan.riskReasons.length > 0 || plan.frontend || plan.backend
      ? "medium"
      : "low";
  plan.l1Frontend = plan.frontend;
  plan.l1Backend = plan.backend;
  plan.l2Required = plan.frontend || plan.backend || plan.infrastructure;
  plan.scopeClasses = [
    ...(plan.frontend ? ["frontend"] : []),
    ...(plan.backend ? ["backend"] : []),
    ...(plan.database ? ["database"] : []),
    ...(plan.authorization ? ["authorization"] : []),
    ...(plan.mcp ? ["mcp"] : []),
    ...(plan.dependencies ? ["dependencies"] : []),
    ...(plan.infrastructure ? ["infrastructure"] : []),
  ];
  return plan;
}

function changedPaths(base, head) {
  try {
    const output = execFileSync(
      "git",
      ["diff", "--name-only", "-z", `${base}...${head}`],
      { encoding: "utf8" },
    );
    return output.split("\0").filter(Boolean);
  } catch {
    // A shallow checkout or unavailable base must expand the test scope, never shrink it.
    return ["__unknown_base__"];
  }
}

function setOutput(name, value) {
  if (!process.env.GITHUB_OUTPUT) return;
  fs.appendFileSync(process.env.GITHUB_OUTPUT, `${name}=${value}\n`);
}

if (
  process.argv[1] &&
  fileURLToPath(import.meta.url) === resolve(process.argv[1])
) {
  const [base, head] = process.argv.slice(2);
  if (!base || !head) {
    process.stderr.write(
      "Usage: node scripts/ci/quality-scope.mjs <base-sha> <head-sha>\n",
    );
    process.exit(2);
  }
  const plan = analyzePaths(changedPaths(base, head));
  process.stdout.write(`${JSON.stringify(plan)}\n`);
  for (const [name, value] of Object.entries({
    plan: JSON.stringify(plan),
    docs_only: plan.docsOnly,
    frontend: plan.frontend,
    backend: plan.backend,
    database: plan.database,
    authorization: plan.authorization,
    mcp: plan.mcp,
    dependencies: plan.dependencies,
    infrastructure: plan.infrastructure,
    risk: plan.risk,
    l2_required: plan.l2Required,
    frontend_pages: plan.frontendPages.join(","),
  }))
    setOutput(name, value);
}
