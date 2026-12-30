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
    "risk",
    "database",
    "authorization",
    "mcp",
  ]
    .filter((field) => plan[field] !== expected[field])
    .map((field) => `scope plan mismatch: ${field}`);
}

export function evaluateAcceptance(plan, needs) {
  const planErrors = validatePlan(plan);
  if (planErrors.length) return { passed: false, checks: [], planErrors };

  // Jobs are consolidated, not synthetic results: each applicable step must
  // succeed for its owning job to succeed. Scope also owns secret scanning;
  // l0 owns static/core, conditional backend and dependency tests;
  // l1-frontend owns only the strict build, budget and sealed artifact.
  // Browser regression is scheduled/manual and is not represented as passed here.
  const checks = [
    ["scope", true],
    ["l0", !plan.docsOnly],
    ["l1-frontend", !plan.docsOnly],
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
    return {
      name,
      applicable,
      result,
      state,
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
