import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const repositoryRoot = path.dirname(projectRoot);
const outputRoot = path.join(projectRoot, "dist");
const manifestName = "BUILD-MANIFEST.txt";
const approvalName = "RELEASE-ARTIFACT-APPROVAL.txt";
const viteManifestName = ".vite/manifest.json";
const generatedNames = new Set([manifestName, approvalName]);

const prohibitedExtensions = /\.(?:sql|sqlite3?|db|dump|bak|backup|csv|tsv|json|jsonl|ndjson|pem|key|zip|gz|br)$/i;
const prohibitedNames = /(?:^|[._-])(?:roster|activation|credential|credentials|migration|import|backup|export|seed)(?:[._-]|$)/i;
const sensitivePatterns = [
  ["private synthetic canary", /REACT_PRIVATE_ARTIFACT_CANARY_[A-Z0-9_-]+/i],
  ["private key material", /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/],
  ["JWT token", /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/],
  ["bearer credential", /\bBearer\s+[A-Za-z0-9._~+\/-]{30,}/i],
  ["JWT secret assignment", /["']?JWT_SECRET["']?\s*[:=]\s*["'][^"'\r\n]{8,}["']/i],
  ["credential assignment", /["']?(?:activationCredential|activation_token_hash|apiKey|api_key|privateKey|private_key)["']?\s*:\s*["'][^"'\r\n]{4,}["']/i],
  ["roster value", /["']?(?:legalName|legal_name|examNo|exam_no|rosterExamNo|roster_exam_no)["']?\s*:\s*["'][^"'\r\n]{2,}["']/i],
  ["restricted access level data", /["']?(?:accessLevel|access_level)["']?\s*:\s*["']?[1-9]\d*["']?/i],
];

function sha256(buffer) {
  return createHash("sha256").update(buffer).digest("hex");
}

function normalizeRelative(file) {
  return file.split(path.sep).join("/");
}

function assertDirectory(directory = outputRoot) {
  const resolved = path.resolve(directory);
  if (fs.existsSync(resolved) && fs.lstatSync(resolved).isSymbolicLink()) {
    throw new Error(`Refusing to inspect or write through a symbolic link: ${resolved}`);
  }
  return resolved;
}

function assertProjectOutputPath() {
  const resolved = assertDirectory(outputRoot);
  const relative = path.relative(projectRoot, resolved);
  assert.ok(relative && !relative.startsWith(`..${path.sep}`) && relative !== "..", "artifact output must be inside frontend/");
  return resolved;
}

function listArtifactFiles(directory, violations) {
  const files = [];
  const visit = current => {
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      const absolute = path.join(current, entry.name);
      const relative = normalizeRelative(path.relative(directory, absolute));
      const metadata = fs.lstatSync(absolute);
      if (metadata.isSymbolicLink()) {
        violations.push(`${relative}: symbolic links are forbidden`);
      } else if (metadata.isDirectory()) {
        visit(absolute);
      } else if (!metadata.isFile()) {
        violations.push(`${relative}: non-regular files are forbidden`);
      } else {
        files.push({ absolute, relative, size: metadata.size });
      }
    }
  };
  visit(directory);
  return files.sort((a, b) => a.relative.localeCompare(b.relative));
}

export function scanArtifactDirectory(directory = outputRoot) {
  const root = assertDirectory(directory);
  assert.ok(fs.existsSync(root) && fs.statSync(root).isDirectory(), `artifact directory does not exist: ${root}`);
  const violations = [];
  const files = listArtifactFiles(root, violations);

  for (const file of files) {
    const basename = path.basename(file.relative);
    if (prohibitedExtensions.test(basename) && file.relative !== viteManifestName) violations.push(`${file.relative}: prohibited data or archive extension`);
    if (prohibitedNames.test(basename)) violations.push(`${file.relative}: prohibited private-data filename`);
    if (file.relative.toLowerCase().endsWith(".map")) {
      violations.push(`${file.relative}: production source maps are disabled`);
    }

    const contents = fs.readFileSync(file.absolute);
    const text = contents.toString("utf8");
    for (const [label, pattern] of sensitivePatterns) {
      if (pattern.test(text)) violations.push(`${file.relative}: matched ${label}`);
    }
    file.sha256 = sha256(contents);
  }

  if (violations.length) {
    throw new Error(`React release artifact scan failed:\n${violations.map(item => `- ${item}`).join("\n")}`);
  }
  return files;
}

function artifactManifest(files) {
  const entries = files
    .filter(file => !generatedNames.has(file.relative))
    .map(file => `${file.sha256}  ${file.relative}`);
  return [`profile=react-release`, ...entries, ""].join("\n");
}

function currentCommit() {
  if (process.env.GITHUB_SHA) return process.env.GITHUB_SHA;
  const gitEntry = path.join(repositoryRoot, ".git");
  const metadata = fs.lstatSync(gitEntry);
  const gitDirectory = metadata.isDirectory()
    ? gitEntry
    : path.resolve(repositoryRoot, fs.readFileSync(gitEntry, "utf8").match(/^gitdir:\s*(.+)\s*$/m)?.[1] || "");
  const head = fs.readFileSync(path.join(gitDirectory, "HEAD"), "utf8").trim();
  if (/^[a-f0-9]{40}$/i.test(head)) return head;
  const reference = head.match(/^ref:\s*(.+)$/)?.[1];
  assert.ok(reference, "Git HEAD must contain a commit or symbolic reference");
  const looseReference = path.join(gitDirectory, reference);
  if (fs.existsSync(looseReference)) return fs.readFileSync(looseReference, "utf8").trim();
  const packedReferences = path.join(gitDirectory, "packed-refs");
  if (fs.existsSync(packedReferences)) {
    const match = fs.readFileSync(packedReferences, "utf8").match(new RegExp(`^([a-f0-9]{40}) ${reference.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, "m"));
    if (match) return match[1];
  }
  throw new Error(`Unable to resolve Git reference ${reference}`);
}

function sourceMetadata() {
  const commit = currentCommit();
  assert.match(commit, /^[a-f0-9]{40}$/i, "source commit must be a full Git SHA");
  return { commit };
}

function finalizeArtifact() {
  assertProjectOutputPath();
  const files = scanArtifactDirectory();
  assert.ok(files.some(file => file.relative === "index.html"), "release artifact must contain index.html");

  const manifest = artifactManifest(files);
  fs.writeFileSync(path.join(outputRoot, manifestName), manifest, "utf8");
  const manifestHash = sha256(Buffer.from(manifest));
  const source = sourceMetadata();
  fs.writeFileSync(path.join(outputRoot, approvalName), [
    "profile=react-release",
    `source-commit=${source.commit}`,
    "source-maps=disabled",
    "private-data-scan=passed",
    `manifest-sha256=${manifestHash}`,
    "production-approval=not-granted",
    "",
  ].join("\n"), "utf8");
  verifyFinalizedArtifact();
  process.stdout.write(`React release artifact scanned and manifested (${files.length} files; production approval not granted)\n`);
}

export function verifyFinalizedArtifact(directory = outputRoot) {
  const root = assertDirectory(directory);
  const files = scanArtifactDirectory(root);
  const manifestPath = path.join(root, manifestName);
  const approvalPath = path.join(root, approvalName);
  assert.ok(fs.existsSync(manifestPath), `${manifestName} is missing`);
  assert.ok(fs.existsSync(approvalPath), `${approvalName} is missing`);

  const manifest = fs.readFileSync(manifestPath, "utf8");
  assert.equal(manifest, artifactManifest(files), `${manifestName} does not match current output hashes`);
  const approval = fs.readFileSync(approvalPath, "utf8");
  assert.match(approval, /^profile=react-release\n/);
  assert.match(approval, /^source-commit=[a-f0-9]{40}$/m);
  assert.match(approval, /^source-maps=disabled$/m);
  assert.match(approval, /^private-data-scan=passed$/m);
  assert.match(approval, /^production-approval=not-granted$/m);
  assert.ok(approval.includes(`manifest-sha256=${sha256(Buffer.from(manifest))}`), `${approvalName} manifest hash is invalid`);
  return files;
}

function prepareOutput() {
  assertProjectOutputPath();
  process.stdout.write("React output path is safe for Vite build\n");
}

const mode = process.argv[2];
if (mode === "--prepare") prepareOutput();
else if (mode === "--finalize") finalizeArtifact();
else if (mode === "--verify") {
  const files = verifyFinalizedArtifact();
  process.stdout.write(`React release artifact verified (${files.length} files)\n`);
} else if (import.meta.url === `file://${process.argv[1]}`) {
  throw new Error("Usage: node scripts/scan-artifact.mjs --prepare|--finalize|--verify");
}
