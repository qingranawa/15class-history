import { execFileSync } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { PNG } from "pngjs";

export async function renderContext(cwd, engine, browserVersion) {
  const git = (args) =>
    execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
  const release = await fs
    .readFile("/etc/os-release", "utf8")
    .catch((error) => {
      if (error.code === "ENOENT") return "";
      throw error;
    });
  return {
    profile: process.env.VISUAL_RENDER_PROFILE || "unspecified",
    configuredContainerImage: process.env.VISUAL_CONTAINER_IMAGE || null,
    osRelease: Object.fromEntries(
      release
        .split("\n")
        .map((line) => line.match(/^(ID|VERSION_ID|VERSION_CODENAME)=(.*)$/))
        .filter(Boolean)
        .map(([, name, value]) => [name, value.replace(/^"|"$/g, "")]),
    ),
    platform: os.platform(),
    architecture: os.arch(),
    kernelRelease: os.release(),
    runnerImage: process.env.ImageOS || null,
    runnerImageVersion: process.env.ImageVersion || null,
    engine,
    browserVersion,
    sourceCommit: git(["rev-parse", "HEAD"]),
    sourceTree: git(["rev-parse", "HEAD^{tree}"]),
  };
}

export async function referenceWithFailureEvidence({
  resolveReference,
  output,
  key,
  before,
  after,
  historicalDiff,
  context,
}) {
  try {
    return resolveReference();
  } catch (error) {
    // Integrity assertions still fail. Save the actual historical comparison
    // before propagating the error so reviewers can investigate it.
    for (const [suffix, image] of [
      ["before", before],
      ["after", after],
      ["diff", historicalDiff],
    ]) {
      await fs.writeFile(
        path.join(output, key + "-" + suffix + ".png"),
        PNG.sync.write(image),
      );
    }
    await fs.writeFile(
      path.join(output, key + "-reference-failure.json"),
      JSON.stringify({ key, context, error: error.message }, null, 2) + "\n",
    );
    throw error;
  }
}
