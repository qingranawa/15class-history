/** Explicit diagnostic candidate. Never grants stage, budget or production approval. */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const REPOSITORY = "qingran-meow/15class-history";
const REPOSITORY_ID = 1225666243;
const MAX_ARCHIVE_BYTES = 100 * 1024 * 1024;
const fullSha = value => typeof value === 'string' && /^[a-f0-9]{40}$/.test(value);
const sha256 = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const fingerprint = value => typeof value === 'string' && /^[A-F0-9]{40,64}$/.test(value);
const positive = value => Number.isSafeInteger(value) && value > 0;
const json = file => JSON.parse(fs.readFileSync(file, 'utf8'));
const need = (condition, message) => assert.ok(condition, message);
const text = (cmd, args, options = {}) => execFileSync(cmd, args, { encoding: 'utf8', maxBuffer: 8 * 1024 * 1024, ...options }).trim();

export function signedFingerprint(status, expected) {
  need(fingerprint(expected), 'explicit trusted signer fingerprint required');
  const valid = status.split('\n').filter(line => line.startsWith('[GNUPG:] VALIDSIG '));
  need(valid.length === 1, 'exactly one valid signature required');
  need(!/\[GNUPG:\] (?:REVKEYSIG|EXPKEYSIG|EXPSIG|BADSIG|ERRSIG|NO_PUBKEY)\b/.test(status), 'invalid, expired or revoked signature');
  const fields = valid[0].split(/\s+/);
  // VALIDSIG includes the signing subkey and, where applicable, primary key fingerprint.
  need(fields[2] === expected || fields[11] === expected, 'signer is not the approved key');
  return expected;
}

// Each identity is independent of the bundle. Jobs/registry are only supplied by
// the live GitHub read in the CLI, while expected comes from a reviewed record.
function approvedRunner(expected) {
  assert.equal(expected.repository, REPOSITORY, 'unexpected repository');
  assert.equal(expected.repositoryId, REPOSITORY_ID, 'unexpected repository ID');
  const runner = expected.runner;
  need(runner && runner.scope === 'repository-dedicated' && positive(runner.id),
    'approved repository-dedicated runner is required');
  need(typeof runner.name === 'string' && /^qingran-history-[a-zA-Z0-9_-]+$/.test(runner.name),
    'approved History runner name is required');
  need(typeof runner.os === 'string' && runner.os.length > 0, 'approved runner OS is required');
  need(Number.isSafeInteger(runner.groupId) && runner.groupId >= 0 && typeof runner.groupName === 'string'
    && (runner.groupId === 0 || runner.groupName.length > 0), 'exact observed runner group is required');
  need(typeof runner.dedicatedLabel === 'string' && /^qingran-history-[a-zA-Z0-9_-]+$/.test(runner.dedicatedLabel),
    'exclusive History runner label is required');
  for (const labels of [runner.jobLabels, runner.registryLabels]) {
    need(Array.isArray(labels) && labels.every(label => typeof label === 'string' && label.length > 0)
      && new Set(labels).size === labels.length && labels.includes(runner.dedicatedLabel), 'exact runner labels are required');
  }
  need(runner.jobLabels.every(label => runner.registryLabels.includes(label)), 'job labels must be present in registry');
  const isolation = runner.isolation;
  need(isolation?.repositoryId === REPOSITORY_ID && isolation.runnerId === runner.id && isolation.shared === false
    && isolation.productionCredentials === false && isolation.reviewed === true && sha256(isolation.recordSha256),
    'independently reviewed isolation record for this repo and runner is required');
  return runner;
}

function verifyRunner(job, registry, runner, expected) {
  const jobUrl = `https://api.github.com/repos/${REPOSITORY}/actions/jobs/${expected.jobId}`;
  assert.equal(job.url, jobUrl, 'approved job does not belong to History');
  assert.equal(job.id, expected.jobId, 'unexpected job ID');
  assert.equal(job.head_sha, expected.source, 'job source differs');
  need(positive(job.runner_id) && job.status === 'completed', 'job never executed on a runner');
  assert.equal(job.runner_id, runner.id, 'job did not execute on the approved History runner');
  assert.equal(job.runner_name, runner.name, 'job runner name differs');
  assert.equal(job.runner_group_id, runner.groupId, 'job runner group ID differs');
  assert.equal(job.runner_group_name, runner.groupName, 'job runner group name differs');
  assert.deepEqual([...job.labels].sort(), [...runner.jobLabels].sort(), 'job runner labels differ');
  need(registry && registry.id === runner.id && registry.name === runner.name && registry.os === runner.os,
    'runner identity is not registered in the exact History repo');
  need(registry.ephemeral === false, 'ephemeral pilot is not the approved persistent runner');
  assert.deepEqual(registry.labels.map(item => item.name).sort(), [...runner.registryLabels].sort(), 'registry runner labels differ');
  need(registry.labels.some(item => item.type === 'custom' && item.name === runner.dedicatedLabel),
    'runner lacks the approved custom History label');
}

const payloadPath = value => typeof value === 'string' && value.split('/').every(part =>
  /^[A-Za-z0-9._-]+$/.test(part) && part !== '.' && part !== '..' && part.toLowerCase() !== 'proof.json');
const requiredPayload = ['index.html', '.vite/manifest.json', 'BUILD-MANIFEST.txt', 'RELEASE-ARTIFACT-APPROVAL.txt'];

export function payloadManifest(files) {
  need(Array.isArray(files) && files.length <= 999, 'invalid payload inventory');
  const seen = new Set();
  const records = files.map(file => {
    need(payloadPath(file.path) && Number.isSafeInteger(file.bytes) && file.bytes >= 0 && sha256(file.sha256), 'invalid payload file');
    const pathKey = file.path.toLowerCase();
    need(!seen.has(pathKey), 'case-colliding payload path');
    seen.add(pathKey);
    return [file.path, file.bytes, file.sha256];
  }).sort((a, b) => a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0);
  for (const [file] of records) {
    const parts = file.toLowerCase().split('/');
    for (let n = 1; n < parts.length; n++) need(!seen.has(parts.slice(0, n).join('/')), 'payload file/directory collision');
  }
  need(requiredPayload.every(file => records.some(record => record[0] === file)), 'incomplete finalized payload');
  return { root: 'dist/', fileCount: records.length, manifestSha256: digest(JSON.stringify(['history-release-payload-v1', records])) };
}

export function verifyBinding({ proof, run, artifact, jobs, commit, registry, sourceLockSha256, zipSha256, files }, expected) {
  const runner = approvedRunner(expected);
  need(fullSha(expected.source) && fullSha(expected.workflowSha), 'full source and approved workflow SHA required');
  assert.equal(expected.workflowSha, expected.source, 'workflow must use the same reviewed commit');
  need(fingerprint(expected.signer), 'explicit approved signer required');
  need(positive(expected.runId) && positive(expected.attempt) && positive(expected.jobId) && positive(expected.artifactId), 'exact run/attempt/job/artifact IDs required');
  need(proof.schemaVersion === 2 && proof.kind === 'business-ci-provenance-candidate', 'unsupported proof');
  assert.equal(proof.productionApproval, false);
  assert.equal(proof.budgetActivation, false);
  assert.equal(proof.source.repository, expected.repository);
  assert.equal(proof.source.commit, expected.source);
  assert.equal(proof.source.signer, expected.signer);
  assert.equal(commit.sha, expected.source);
  need(commit.commit?.verification?.verified === true && commit.commit.verification.reason === 'valid', 'GitHub has not verified source signature');
  assert.equal(proof.source.tree, commit.commit.tree.sha);
  assert.equal(run.repository?.full_name, expected.repository);
  assert.equal(run.head_repository?.full_name, expected.repository);
  assert.equal(run.repository?.id, expected.repositoryId);
  assert.equal(run.head_repository?.id, expected.repositoryId);
  assert.equal(run.head_sha, expected.source, 'run source differs');
  assert.equal(run.id, expected.runId);
  assert.equal(run.run_attempt, expected.attempt, 'stale run attempt');
  assert.equal(run.status, 'completed');
  assert.equal(run.path, expected.workflowPath);
  assert.equal(run.head_branch, expected.branch);
  need(['workflow_dispatch', 'push'].includes(run.event), 'PR merge refs/fork events are not approved diagnostic sources');
  assert.equal(proof.execution.runId, expected.runId);
  assert.equal(proof.execution.attempt, expected.attempt);
  assert.equal(proof.execution.workflowSha, expected.workflowSha);
  assert.equal(proof.execution.workflowRef, `${expected.repository}/${expected.workflowPath}@refs/heads/${expected.branch}`);
  assert.equal(artifact.id, expected.artifactId);
  assert.equal(artifact.name, expected.artifactName);
  assert.equal(artifact.expired, false);
  assert.equal(artifact.workflow_run?.id, expected.runId);
  assert.equal(artifact.workflow_run?.head_sha, expected.source);
  assert.equal(artifact.workflow_run?.repository_id, expected.repositoryId);
  assert.equal(artifact.workflow_run?.head_repository_id, expected.repositoryId);
  assert.equal(artifact.digest, `sha256:${zipSha256}`, 'downloaded ZIP differs from GitHub digest');
  const matching = jobs.filter(job => job.name === expected.jobName);
  need(matching.length === 1, 'exactly one approved build job required');
  const job = matching[0];
  need(job.run_id === expected.runId && job.run_attempt === expected.attempt, 'job is from another attempt');
  verifyRunner(job, registry, runner, expected);
  need(job.conclusion === 'success', 'diagnostic build job did not succeed');
  need(job.steps?.some(s => s.name === expected.buildStep && s.conclusion === 'success'), 'provenance build step missing or failed');
  need(job.steps?.some(s => s.name === expected.uploadStep && s.conclusion === 'success'), 'artifact upload step missing or failed');
  const created = Date.parse(artifact.created_at);
  need(Number.isFinite(created) && created >= Date.parse(job.started_at) && created <= Date.parse(job.completed_at), 'artifact is outside approved job interval');
  const payload = payloadManifest(files);
  assert.deepEqual(proof.payload, payload, 'archive payload differs from build inventory digest');
  assert.equal(proof.toolchain.node, expected.node);
  assert.equal(proof.toolchain.vite, expected.vite);
  need(proof.toolchain.viteCli.startsWith(`vite/${expected.vite} `), 'installed Vite CLI version differs');
  need(/^[a-f0-9]{64}$/.test(sourceLockSha256), 'independent source lock digest missing');
  assert.equal(proof.toolchain.lockSha256, sourceLockSha256, 'build lockfile differs from signed source');
  need(/^[a-f0-9]{64}$/.test(proof.toolchain.viteCliSha256), 'recorded CLI digest missing');
  need(proof.checks.typecheck === 0 && proof.checks.vite === 0 && proof.checks.artifact === 0 && proof.checks.candidate === 0, 'build, scanner or candidate checks failed');
  need([0, 1].includes(proof.checks.frozen), 'frozen check was not executed normally');
  return { status: 'ci_artifact_bound_not_stage_accepted', source: expected.source, runId: run.id,
    attempt: expected.attempt, jobId: job.id, runnerId: runner.id, runnerName: runner.name, runnerScope: runner.scope,
    artifactId: artifact.id, artifactZipSha256: zipSha256, payloadRoot: payload.root,
    payloadManifestSha256: payload.manifestSha256, payloadFileCount: payload.fileCount,
    frozenGatePassed: proof.checks.frozen === 0, recordedViteCliSha256: proof.toolchain.viteCliSha256,
    viteCliDigestIndependentlyVerified: false, requiredChecksEvaluated: false, productionApproval: false, budgetActivation: false };
}

function inventory(root) {
  const found = [];
  let totalBytes = 0;
  need(fs.lstatSync(root).isDirectory(), 'payload root must be a real directory');
  function visit(dir) {
    for (const item of fs.readdirSync(dir, { withFileTypes: true })) {
      const file = path.join(dir, item.name), rel = path.relative(root, file).split(path.sep).join('/');
      need(!item.isSymbolicLink(), 'symlink in artifact');
      if (item.isDirectory()) visit(file);
      else {
        need(item.isFile() && payloadPath(rel), 'unsafe payload entry');
        need(found.length < 999, 'payload exceeds file limit');
        const bytes = readRegularBytes(file, MAX_ARCHIVE_BYTES - totalBytes);
        totalBytes += bytes.length;
        found.push({ path: rel, bytes: bytes.length, sha256: digest(bytes) });
      }
    }
  }
  visit(root); return found.sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
}

export function verifyPayloadDirectory(root, expectedDigest) {
  need(sha256(expectedDigest), 'verified payload manifest SHA-256 required');
  const payload = payloadManifest(inventory(path.resolve(root)));
  assert.equal(payload.manifestSha256, expectedDigest, 'staging payload differs from verified CI payload');
  return { status: 'payload_bytes_verified_not_publish_approved', payloadManifestSha256: payload.manifestSha256,
    payloadFileCount: payload.fileCount, productionApproval: false, requiredChecksEvaluated: false };
}

function build(root, out, expected) {
  const runner = approvedRunner(expected);
  root = fs.realpathSync(root); out = path.resolve(out);
  need(!fs.existsSync(out), 'output must not already exist');
  const relative = path.relative(root, out);
  need(relative === '..' || relative.startsWith(`..${path.sep}`), 'evidence output must be outside checkout');
  const git = args => text('git', ['-C', root, ...args]);
  need(fullSha(expected.source), 'full expected source required');
  assert.equal(git(['rev-parse', 'HEAD']), expected.source, 'actual checkout differs from expected source');
  const clean = () => assert.equal(git(['status', '--porcelain=v1', '--untracked-files=all']), '', 'checkout is not clean');
  clean();
  const verify = spawnSync('git', ['-C', root, 'verify-commit', '--raw', expected.source], { encoding: 'utf8' });
  assert.equal(verify.status, 0, 'git signature verification failed');
  const signer = signedFingerprint(verify.stderr, expected.signer);
  need(process.env.GITHUB_ACTIONS === 'true', 'real Actions context required; local checks are not formal CI');
  assert.equal(process.env.GITHUB_REPOSITORY, expected.repository);
  assert.equal(process.env.GITHUB_REPOSITORY_ID, String(expected.repositoryId));
  assert.equal(process.env.RUNNER_ENVIRONMENT, 'self-hosted', 'approved self-hosted runner required');
  assert.equal(process.env.RUNNER_NAME, runner.name, 'approved History runner required');
  assert.equal(process.env.GITHUB_SHA, expected.source);
  assert.equal(process.env.GITHUB_WORKFLOW_SHA, expected.workflowSha);
  assert.equal(process.env.GITHUB_WORKFLOW_REF, `${expected.repository}/${expected.workflowPath}@refs/heads/${expected.branch}`);
  const runId = Number(process.env.GITHUB_RUN_ID), attempt = Number(process.env.GITHUB_RUN_ATTEMPT);
  need(positive(runId) && positive(attempt), 'Actions run identity missing');
  const front = path.join(root, 'frontend');
  const locked = json(path.join(front, 'package-lock.json')).packages['node_modules/vite'];
  assert.equal(process.version, expected.node);
  assert.equal(locked.version, expected.vite);
  need(typeof locked.integrity === 'string' && locked.integrity.startsWith('sha512-'), 'Vite lock integrity required');
  fs.mkdirSync(out, { recursive: false });
  const run = (name, command, args, allowed = [0]) => {
    const logfile = fs.openSync(path.join(out, `${name}.log`), 'wx');
    let result;
    try { result = spawnSync(command, args, { cwd: front, stdio: ['ignore', logfile, logfile], env: process.env }); }
    finally { fs.closeSync(logfile); }
    need(allowed.includes(result.status), `${name} failed; see local evidence log`); return result.status;
  };
  // Fresh lock-resolved installation; no caller-provided Vite executable or dist reuse.
  run('install', 'npm', ['ci', '--no-audit', '--no-fund']); clean();
  const viteCli = path.join(front, 'node_modules/vite/bin/vite.js');
  assert.equal(json(path.join(front, 'node_modules/vite/package.json')).version, expected.vite);
  const observedCli = text(process.execPath, [viteCli, '--version'], { cwd: front });
  need(observedCli.startsWith(`vite/${expected.vite} `), 'actual CLI version differs');
  run('prepare', process.execPath, ['scripts/scan-artifact.mjs', '--prepare']);
  const checks = {};
  checks.typecheck = run('typecheck', 'npm', ['run', 'typecheck']);
  checks.vite = run('vite', process.execPath, [viteCli, 'build']);
  run('finalize', process.execPath, ['scripts/scan-artifact.mjs', '--finalize']);
  checks.artifact = run('artifact', process.execPath, ['scripts/scan-artifact.mjs', '--verify']);
  checks.frozen = run('frozen', process.execPath, ['scripts/check-performance-budget.mjs'], [0, 1]);
  checks.candidate = run('candidate', process.execPath, ['scripts/check-business-performance-candidate.mjs', '--candidate', '--expect-source', expected.source]);
  clean();
  const bundle = path.join(out, 'bundle'); fs.mkdirSync(bundle);
  fs.cpSync(path.join(front, 'dist'), path.join(bundle, 'dist'), { recursive: true, dereference: false });
  const payload = payloadManifest(inventory(path.join(bundle, 'dist')));
  const proof = { schemaVersion: 2, kind: 'business-ci-provenance-candidate', productionApproval: false, budgetActivation: false,
    source: { repository: expected.repository, commit: expected.source, tree: git(['rev-parse', 'HEAD^{tree}']), signer },
    execution: { runId, attempt, workflowRef: process.env.GITHUB_WORKFLOW_REF, workflowSha: process.env.GITHUB_WORKFLOW_SHA },
    toolchain: { node: process.version, npm: text('npm', ['--version']), vite: expected.vite, viteCli: observedCli,
      lockSha256: digest(fs.readFileSync(path.join(front, 'package-lock.json'))), viteCliSha256: digest(fs.readFileSync(viteCli)) }, checks, payload };
  fs.writeFileSync(path.join(bundle, 'proof.json'), JSON.stringify(proof, null, 2) + '\n', { flag: 'wx' });
  return { status: 'diagnostic_bundle_created_not_gate_pass', bundle, frozenGatePassed: checks.frozen === 0, productionApproval: false };
}

async function readGitHub(endpoint) {
  const headers = { Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' };
  if (process.env.GH_TOKEN || process.env.GITHUB_TOKEN) headers.Authorization = `Bearer ${process.env.GH_TOKEN || process.env.GITHUB_TOKEN}`;
  const response = await fetch(`https://api.github.com${endpoint}`, { headers, redirect: 'error', signal: AbortSignal.timeout(30000) });
  need(response.ok, `GitHub metadata read failed: HTTP ${response.status}`);
  return response.json();
}

function readRegularBytes(file, limit) {
  const fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
  try {
    const stat = fs.fstatSync(fd);
    need(stat.isFile() && stat.size <= limit, 'invalid input size/type');
    const bytes = Buffer.alloc(stat.size);
    let offset = 0;
    while (offset < bytes.length) {
      const count = fs.readSync(fd, bytes, offset, bytes.length - offset, null);
      need(count > 0, 'incomplete input read'); offset += count;
    }
    need(fs.readSync(fd, Buffer.alloc(1), 0, 1, null) === 0, 'input changed size while reading');
    return bytes;
  } finally { fs.closeSync(fd); }
}

export function readArchive(zip) {
  // One private byte buffer; it is never exposed and the path is not read again.
  const archive = readRegularBytes(zip, MAX_ARCHIVE_BYTES);
  need(archive.length > 0, 'empty archive');
  const code = String.raw`import io,zipfile,hashlib,json,re,sys,stat

def require(condition, message):
 if not condition: raise ValueError(message)

with zipfile.ZipFile(io.BytesIO(sys.stdin.buffer.read())) as z:
 infos=z.infolist();names=[i.filename for i in infos]
 require(len(names)==len(set(names)) and len(names)<=1000,'duplicate or excessive archive entries')
 require(sum(i.file_size for i in infos)<=100*1024*1024,'uncompressed archive exceeds limit')
 require('proof.json' in names and z.getinfo('proof.json').file_size<=1024*1024,'missing or oversized evidence envelope')
 files=[]
 for i in infos:
  n=i.filename
  mode=stat.S_IFMT(i.external_attr>>16)
  require(n==i.orig_filename and mode in (0,stat.S_IFREG,stat.S_IFDIR),'invalid archive entry type or name')
  require(mode!=stat.S_IFDIR or i.is_dir(),'directory metadata on a file path')
  require(mode!=stat.S_IFREG or not i.is_dir(),'file metadata on a directory path')
  if n=='proof.json': continue
  require(n.startswith('dist/'),'non-payload archive member')
  p=n[5:-1] if i.is_dir() else n[5:]
  if n=='dist/': continue
  require(all(re.fullmatch(r'[A-Za-z0-9._-]+',x) and x.lower() not in ('.','..','proof.json') for x in p.split('/')),'unsafe archive path')
  if i.is_dir(): continue
  b=z.read(i)
  files.append(dict(path=p,bytes=len(b),sha256=hashlib.sha256(b).hexdigest()))
 print(json.dumps(dict(proof=json.loads(z.read('proof.json')),files=sorted(files,key=lambda x:x['path']))))`;
  const zipSha256 = digest(archive);
  const data = JSON.parse(text('python3', ['-I', '-c', code], { input: archive }));
  return { ...data, zipSha256 };
}

async function verify(zip, expected) {
  const runner = approvedRunner(expected);
  need(fullSha(expected.source) && expected.workflowSha === expected.source, 'reviewed exact source/workflow required before metadata access');
  need(positive(expected.runId) && positive(expected.attempt) && positive(expected.jobId) && positive(expected.artifactId), 'exact positive CI IDs required before metadata access');
  const prefix = `/repos/${expected.repository}`;
  // Independently fetch metadata; neither a JSON export nor env variables are accepted as CI proof.
  const [run, artifact, response, commit, lock, registry] = await Promise.all([
    readGitHub(`${prefix}/actions/runs/${expected.runId}`),
    readGitHub(`${prefix}/actions/artifacts/${expected.artifactId}`),
    readGitHub(`${prefix}/actions/runs/${expected.runId}/attempts/${expected.attempt}/jobs?per_page=100`),
    readGitHub(`${prefix}/commits/${expected.source}`),
    readGitHub(`${prefix}/contents/frontend/package-lock.json?ref=${expected.source}`),
    readGitHub(`${prefix}/actions/runners/${runner.id}`),
  ]);
  need(response.total_count <= 100, 'job pagination exceeds explicit candidate scope');
  need(lock.encoding === 'base64' && typeof lock.content === 'string', 'signed-source lockfile unavailable');
  const sourceLockSha256 = digest(Buffer.from(lock.content, 'base64'));
  return verifyBinding({ ...readArchive(zip), run, artifact, jobs: response.jobs, commit, registry, sourceLockSha256 }, expected);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const [mode, input, expectedFile, out] = process.argv.slice(2);
    need((['verify','verify-payload'].includes(mode) && input && expectedFile && !out)
      || (mode === 'build' && input && expectedFile && out),
    'Usage: ... build <checkout> <approved-expectations.json> <new-output-dir> | verify <artifact.zip> <approved-expectations.json> | verify-payload <directory> <verified-manifest-sha256>');
    let result;
    if (mode === 'verify-payload') result = verifyPayloadDirectory(input, expectedFile);
    else {
      const expected = json(expectedFile);
      need(expected.workflowSha === expected.source, 'candidate requires same-commit non-reusable workflow');
      result = mode === 'build' ? build(input, out, expected) : await verify(input, expected);
    }
    console.log(JSON.stringify(result, null, 2));
  } catch (error) { console.error(JSON.stringify({ status: 'provenance_rejected', productionApproval: false, reason: error.message })); process.exitCode = 2; }
}
