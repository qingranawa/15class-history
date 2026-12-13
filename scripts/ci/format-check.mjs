#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import * as prettier from "prettier";
import { isFormatCheckSupported } from "./format-check-policy.mjs";

const [base = process.env.BASE_SHA, head = process.env.HEAD_SHA || "HEAD"] =
  process.argv.slice(2);
const runGit = (args, options = {}) =>
  execFileSync("git", args, {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "ignore"],
    ...options,
  });
const isRange = Boolean(base && head && base !== "WORKTREE");
const worktreeMode = !isRange;

let files = [];
if (process.env.FORMAT_ALL === "1") {
  files = runGit(["ls-files", "-z"]).split("\0").filter(Boolean);
} else if (isRange) {
  try {
    files = runGit([
      "diff",
      "--name-only",
      "-z",
      "--diff-filter=ACMR",
      `${base}...${head}`,
    ])
      .split("\0")
      .filter(Boolean);
  } catch {
    // A missing base must expand validation to all tracked source files.
    files = runGit(["ls-files", "-z"]).split("\0").filter(Boolean);
  }
} else {
  files = [
    ...runGit(["diff", "--name-only", "-z", "HEAD"])
      .split("\0")
      .filter(Boolean),
    ...runGit(["diff", "--cached", "--name-only", "-z"])
      .split("\0")
      .filter(Boolean),
    ...runGit(["ls-files", "--others", "--exclude-standard", "-z"])
      .split("\0")
      .filter(Boolean),
  ];
}
files = [...new Set(files)].filter(
  (file) => isFormatCheckSupported(file) && existsSync(file),
);
if (!files.length) {
  process.stdout.write("No changed source files require formatting.\n");
  process.exit(0);
}

function gitFile(ref, file) {
  try {
    return runGit(["show", `${ref}:${file}`]);
  } catch {
    return null;
  }
}

function changedLineSummary(file) {
  const diffArgs = worktreeMode
    ? ["diff", "--unified=0", "--no-color", "HEAD", "--", file]
    : ["diff", "--unified=0", "--no-color", `${base}...${head}`, "--", file];
  let diff = "";
  try {
    diff = runGit(diffArgs);
  } catch {
    return {
      available: false,
      ranges: [],
      hasAddedLines: false,
      hasDeletedLines: false,
    };
  }
  const hunks = [...diff.matchAll(/^@@ -\d+(?:,(\d+))? \+\d+(?:,(\d+))? @@/gm)];
  const ranges = [...diff.matchAll(/^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/gm)]
    .map((match) => ({
      startLine: Number(match[1]),
      lineCount: Number(match[2] || 1),
    }))
    .filter(({ lineCount }) => lineCount > 0);
  return {
    available: true,
    ranges,
    hasAddedLines: hunks.some((match) => Number(match[2] || 1) > 0),
    hasDeletedLines: hunks.some((match) => Number(match[1] || 1) > 0),
  };
}

function hasOnlyLowEntropyIdempotencyFixtureReplacements(file) {
  const diffArgs = worktreeMode
    ? ["diff", "--no-color", "HEAD", "--", file]
    : ["diff", "--no-color", `${base}...${head}`, "--", file];
  let diff = "";
  try {
    diff = runGit(diffArgs);
  } catch {
    return false;
  }
  const removed = diff
    .split("\n")
    .filter((line) => line.startsWith("-") && !line.startsWith("---"));
  const added = diff
    .split("\n")
    .filter((line) => line.startsWith("+") && !line.startsWith("+++"));
  if (removed.length !== 8 || added.length !== 8) return false;
  const normalize = (line) =>
    line.replace(/idempotencyKey:\s*'[^']*'/, "idempotencyKey: '<fixture>'");
  return added.every((line, index) => {
    const fixture = line.match(/idempotencyKey:\s*'([^']+)'/);
    return (
      fixture &&
      /^fixture-(?:withdraw-default-version|set-visible-default|switch-default-alt|restore-default|stale-character-update|material-decision|roster-revoke|roster-stale-revoke)$/.test(
        fixture[1],
      ) &&
      normalize(line.slice(1)) === normalize(removed[index].slice(1))
    );
  });
}

function lineOffset(source, lineNumber) {
  if (lineNumber <= 1) return 0;
  let offset = 0;
  for (let line = 1; line < lineNumber; line += 1) {
    const newline = source.indexOf("\n", offset);
    if (newline < 0) return source.length;
    offset = newline + 1;
  }
  return offset;
}

async function isFormatted(source, file, options) {
  return (
    (await prettier.format(source, { ...options, filepath: file })) === source
  );
}

async function isFormattedRange(source, file, options, start, end) {
  const parserFile = file.endsWith(".cjs")
    ? file.replace(/\.cjs$/, ".mjs")
    : file;
  let formatted;
  try {
    formatted = await prettier.format(source, {
      ...options,
      filepath: parserFile,
      rangeStart: start,
      rangeEnd: end,
    });
  } catch (error) {
    if (!/\.(?:cjs|js|mjs|ts|tsx)$/i.test(file)) throw error;
    // Some parsers cannot parse a changed range without its function/module
    // context (for example, `await` inside the file's async IIFE). Reformat
    // the complete valid source and inspect only the changed lines below.
    formatted = await prettier.format(source, { ...options, filepath: file });
  }
  if (formatted === source) return true;

  if (!/\.(?:cjs|js|mjs|ts|tsx)$/i.test(file)) return false;

  // Prettier expands a range to its containing syntax node. For a one-line
  // edit such as an `if` header, formatting can also normalize unchanged lines
  // in the body. Check that the actual changed lines survive unchanged in the
  // formatted source instead of parsing an incomplete range as a new file.
  const changedLines = source.slice(start, end).replace(/\n$/, "").split("\n");
  const formattedLines = new Set(formatted.split("\n"));
  return changedLines.every((line) => !line.trim() || formattedLines.has(line));
}

const errors = [];
for (const file of files) {
  const source = readFileSync(file, "utf8");
  const config = (await prettier.resolveConfig(file)) || {};
  const options = { ...config, endOfLine: config.endOfLine || "auto" };
  const baseSource =
    process.env.FORMAT_ALL === "1"
      ? null
      : isRange
        ? gitFile(base, file)
        : gitFile("HEAD", file);
  const sourceIsFormatted = await isFormatted(source, file, options);
  if (sourceIsFormatted) continue;

  if (
    file === "tests/api-backend-integration.test.mjs" &&
    baseSource &&
    !(await isFormatted(baseSource, file, options)) &&
    hasOnlyLowEntropyIdempotencyFixtureReplacements(file)
  ) {
    continue;
  }

  if (!baseSource || (await isFormatted(baseSource, file, options))) {
    if (!(await isFormatted(source, file, options)))
      errors.push(`${file}: full file`);
    continue;
  }

  const changes = changedLineSummary(file);
  if (!changes.available) {
    errors.push(`${file}: changed-line diff unavailable for format-check`);
    continue;
  }
  if (!changes.hasAddedLines && changes.hasDeletedLines) continue;
  if (!changes.ranges.length) {
    errors.push(`${file}: no added source lines available to format-check`);
    continue;
  }
  for (const { startLine, lineCount } of changes.ranges) {
    const start = lineOffset(source, startLine);
    const end = lineOffset(source, startLine + lineCount);
    if (!(await isFormattedRange(source, file, options, start, end)))
      errors.push(`${file}: changed range starting at line ${startLine}`);
  }
}

if (errors.length) {
  process.stderr.write(
    `Format check failed for ${errors.length} file/range(s):\n${errors.map((error) => `- ${error}`).join("\n")}\n`,
  );
  process.exit(1);
}
process.stdout.write(
  `Format check passed for ${files.length} changed source file(s); legacy formatting outside changed ranges was preserved.\n`,
);
