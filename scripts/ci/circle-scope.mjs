import { execFileSync } from "node:child_process";
import { analyzePaths } from "./quality-scope.mjs";

const [base, head, requested] = process.argv.slice(2);
if (
  !base ||
  !head ||
  !["frontend", "dependencies", "backend"].includes(requested)
)
  throw new Error("需要比较范围和受检模块");
const files = execFileSync(
  "git",
  ["diff", "--name-only", "-z", `${base}...${head}`],
  {
    encoding: "utf8",
  },
)
  .split("\0")
  .filter(Boolean);
const plan = analyzePaths(files);
console.log(JSON.stringify({ requested, applicable: plan[requested], plan }));
// 只有明确判定为不适用时调用方才可跳过；Git 错误会直接导致检查失败。
if (!plan[requested]) process.exitCode = 3;
