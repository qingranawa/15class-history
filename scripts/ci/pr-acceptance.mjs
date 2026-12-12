#!/usr/bin/env node
import assert from "node:assert/strict";

export function evaluateAcceptance(plan, needs, { eventName, draft }) {
  const checks = [
    ["scope", true],
    ["l0", !plan.docsOnly],
    ["secret-scan", true],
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
    const result = needs[name]?.result ?? "missing";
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
    return { name, applicable, result, state };
  });
  return {
    passed: checks.every(
      (check) => !check.applicable || check.state === "passed",
    ),
    checks,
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
