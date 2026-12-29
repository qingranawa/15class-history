#!/usr/bin/env node
import assert from "node:assert/strict";
import { analyzePaths } from "./quality-scope.mjs";

// Re-evaluate routing from the scope job's serialized path list. A malformed
// plan must fail closed rather than making an applicable job disappear.
function validatePlan(plan) {
  if (
    !plan ||
    !Array.isArray(plan.changedFiles) ||
    !plan.changedFiles.every(
      (file) => typeof file === "string" && file.length > 0,
    )
  )
    return ["scope plan has no valid changedFiles list"];
  const expected = analyzePaths(plan.changedFiles);
  return [
    "docsOnly",
    "frontend",
    "backend",
    "dependencies",
    "infrastructure",
    "l1Frontend",
    "l1Backend",
    "l2Required",
  ]
    .filter((field) => plan[field] !== expected[field])
    .map((field) => `scope plan mismatch: ${field}`);
}

export function evaluateAcceptance(plan, needs, { eventName, draft }) {
  const planErrors = validatePlan(plan);
  if (planErrors.length) return { passed: false, checks: [], planErrors };

  const checks = [
    ["scope", true],
    ["l0", !plan.docsOnly],
    ["react-build", !plan.docsOnly],
    ["secret-scan", true],
    ["l1-component-states", plan.l1Frontend],
    ["l1-frontend", plan.l1Frontend],
    ["l1-backend", plan.l1Backend],
    ["dependency-review", plan.dependencies],
    [
      "l2-frontend",
      eventName === "pull_request" &&
        !draft &&
        plan.l2Required &&
        plan.frontend,
    ],
    [
      "l2-backend",
      eventName === "pull_request" && !draft && plan.l2Required && plan.backend,
    ],
    [
      "l2-cross-browser",
      eventName === "pull_request" &&
        !draft &&
        plan.l2Required &&
        plan.frontend,
    ],
  ].map(([name, applicable]) => {
    const reusedFrom = name === "l2-backend" ? "l1-backend" : null;
    const result = needs[reusedFrom ?? name]?.result ?? "missing";
    const state = !applicable
      ? "not-applicable"
      : result === "success"
        ? "passed"
        : result === "cancelled"
          ? "cancelled"
          : result === "skipped"
            ? "skipped"
            : result === "missing"
              ? "missing"
              : "failed";
    return {
      name,
      applicable,
      result,
      state,
      ...(reusedFrom ? { reusedFrom } : {}),
    };
  });
  return {
    passed: checks.every(
      (check) => !check.applicable || check.state === "passed",
    ),
    checks,
    planErrors,
  };
}

if (process.argv[1]?.endsWith("pr-acceptance.mjs")) {
  const plan = JSON.parse(process.env.QUALITY_PLAN || "{}");
  const needs = JSON.parse(process.env.QUALITY_NEEDS || "{}");
  const result = evaluateAcceptance(plan, needs, {
    eventName: process.env.GITHUB_EVENT_NAME,
    draft: process.env.PR_DRAFT === "true",
  });
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  assert.equal(
    result.passed,
    true,
    "one or more applicable quality checks did not pass",
  );
}
