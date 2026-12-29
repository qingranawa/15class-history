import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  sealBuild,
  installBuild,
  sourceIdentity,
} from "../../scripts/ci/react-build-handoff.mjs";
const sha = (value) => createHash("sha256").update(value).digest("hex");

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "ci-artifact-fixture-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const git = (...args) =>
    execFileSync("git", args, { cwd: root, stdio: "pipe" }).toString().trim();
  const write = (file, contents) => {
    const full = path.join(root, file);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, contents);
  };
  git("init", "-q");
  write("package-lock.json", '{"lockfileVersion":3}\n');
  write("frontend/package-lock.json", '{"lockfileVersion":3}\n');
  git("add", "package-lock.json", "frontend/package-lock.json");
  git(
    "-c",
    "user.name=Synthetic CI Fixture",
    "-c",
    "user.email=fixture@example.invalid",
    "-c",
    "commit.gpgsign=false",
    "commit",
    "-qm",
    "synthetic fixture",
  );
  const commit = git("rev-parse", "HEAD");
  const env = { GITHUB_SHA: commit, GITHUB_RUN_ID: "12345" };
  const files = {
    ".vite/manifest.json": "{}\n",
    "index.html": "<!doctype html><title>Synthetic</title>\n",
  };
  const manifest =
    "profile=react-release\n" +
    Object.keys(files)
      .sort((a, b) => a.localeCompare(b))
      .map((name) => sha(files[name]) + "  " + name)
      .join("\n") +
    "\n";
  for (const [name, data] of Object.entries(files))
    write("frontend/dist/" + name, data);
  write("frontend/dist/BUILD-MANIFEST.txt", manifest);
  write(
    "frontend/dist/RELEASE-ARTIFACT-APPROVAL.txt",
    [
      "profile=react-release",
      "source-commit=" + commit,
      "source-maps=disabled",
      "private-data-scan=passed",
      "manifest-sha256=" + sha(manifest),
      "production-approval=not-granted",
      "",
    ].join("\n"),
  );
  return {
    root,
    env,
    commit,
    write,
    bundle: path.join(root, "ci-react-artifact"),
    dist: path.join(root, "frontend", "dist"),
  };
}
test("same exact checkout, run, lockfile bytes and manifest installs a single verified artifact", (t) => {
  const f = fixture(t);
  const sealed = sealBuild(f.root, f.bundle, f.env);
  assert.equal(sealed.files, 4);
  fs.rmSync(f.dist, { recursive: true });
  const installed = installBuild(f.root, f.bundle, f.env);
  assert.deepEqual(installed, sealed);
  assert.equal(
    fs.readFileSync(path.join(f.dist, "index.html"), "utf8"),
    "<!doctype html><title>Synthetic</title>\n",
  );
  assert.throws(() => installBuild(f.root, f.bundle, f.env), /existing build/);
});
test("wrong run, changed lockfiles, and checkout mismatch fail closed", (t) => {
  const f = fixture(t);
  sealBuild(f.root, f.bundle, f.env);
  fs.rmSync(f.dist, { recursive: true });
  assert.throws(
    () => installBuild(f.root, f.bundle, { ...f.env, GITHUB_RUN_ID: "12346" }),
    /artifact SHA\/tree\/run\/lock\/runtime mismatch/,
  );
  assert.throws(
    () => sourceIdentity(f.root, { ...f.env, GITHUB_SHA: "0".repeat(40) }),
    /GitHub checkout mismatch/,
  );
  f.write("frontend/package-lock.json", "tampered");
  assert.throws(
    () => installBuild(f.root, f.bundle, f.env),
    /lockfile differs from checked-out source/,
  );
  assert.equal(fs.existsSync(f.dist), false);
});
test("tampered, missing, extra, or linked payload files cannot become the verified consumer build", (t) => {
  const f = fixture(t);
  sealBuild(f.root, f.bundle, f.env);
  fs.rmSync(f.dist, { recursive: true });
  const index = path.join(f.bundle, "dist/index.html");
  const original = fs.readFileSync(index);
  fs.writeFileSync(index, "tampered");
  assert.throws(
    () => installBuild(f.root, f.bundle, f.env),
    /does not match current output hashes/,
  );
  fs.writeFileSync(index, original);
  fs.unlinkSync(index);
  assert.throws(
    () => installBuild(f.root, f.bundle, f.env),
    /does not match current output hashes/,
  );
  fs.writeFileSync(index, original);
  fs.writeFileSync(path.join(f.bundle, "dist/unapproved.js"), "extra");
  assert.throws(
    () => installBuild(f.root, f.bundle, f.env),
    /does not match current output hashes/,
  );
  fs.unlinkSync(path.join(f.bundle, "dist/unapproved.js"));
  fs.symlinkSync("index.html", path.join(f.bundle, "dist/link.html"));
  assert.throws(
    () => installBuild(f.root, f.bundle, f.env),
    /symbolic links are forbidden/,
  );
  assert.equal(fs.existsSync(f.dist), false);
});
test("altered handoff metadata or source approval is independently rejected", (t) => {
  const f = fixture(t);
  sealBuild(f.root, f.bundle, f.env);
  fs.rmSync(f.dist, { recursive: true });
  const manifest = path.join(f.bundle, "manifest.json");
  const info = JSON.parse(fs.readFileSync(manifest, "utf8"));
  info.files[0].sha256 = "0".repeat(64);
  fs.writeFileSync(manifest, JSON.stringify(info));
  assert.throws(
    () => installBuild(f.root, f.bundle, f.env),
    /artifact inventory\/hash mismatch/,
  );
  info.files[0].sha256 = sha("{}\n");
  fs.writeFileSync(manifest, JSON.stringify(info));
  const approval = path.join(f.bundle, "dist/RELEASE-ARTIFACT-APPROVAL.txt");
  fs.writeFileSync(
    approval,
    fs.readFileSync(approval, "utf8").replace(f.commit, "0".repeat(40)),
  );
  assert.throws(
    () => installBuild(f.root, f.bundle, f.env),
    /artifact source mismatch/,
  );
});
