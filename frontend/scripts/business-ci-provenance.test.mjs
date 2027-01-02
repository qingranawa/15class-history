import assert from 'node:assert/strict';
import { test } from 'node:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { signedFingerprint, verifyBinding, digest, readArchive, payloadManifest, verifyPayloadDirectory } from './business-ci-provenance.mjs';

const sha = 'a'.repeat(40), signer = 'A'.repeat(40), tree = 'b'.repeat(40);
const repoId = 1225666243;
const payloadEntries = ['index.html', '.vite/manifest.json', 'BUILD-MANIFEST.txt', 'RELEASE-ARTIFACT-APPROVAL.txt'];
const payloadFiles = () => payloadEntries.map(path => ({ path, bytes: 4, sha256: digest('test') }));
function fixture() {
  const expected = {
    repository: "qingran-meow/15class-history",
    repositoryId: repoId,
    source: sha,
    signer,
    workflowSha: sha,
  runId: 12, attempt: 2, jobId: 45, artifactId: 34, workflowPath: '.github/workflows/approved-diagnostic.yml',
  branch: 'synthetic', artifactName: 'synthetic-build', jobName: 'Build candidate', buildStep: 'Build provenance bundle',
  uploadStep: 'Upload diagnostic', node: 'v24.24.0', vite: '8.4.2',
  runner: { id: 99, name: 'qingran-history-fixture', scope: 'repository-dedicated', groupId: 7, groupName: 'Private synthetic group', os: 'macos',
   dedicatedLabel: 'qingran-history-fixture', jobLabels: ['qingran-history-fixture'], registryLabels: ['qingran-history-fixture', 'self-hosted'],
   isolation: { repositoryId: repoId, runnerId: 99, shared: false, productionCredentials: false, reviewed: true, recordSha256: digest('synthetic reviewed isolation record') } } };
 const files = payloadFiles();
 const data = {
  proof: { schemaVersion: 2, kind: 'business-ci-provenance-candidate', productionApproval: false, budgetActivation: false,
   source: { repository: expected.repository, commit: sha, signer, tree },
   execution: { runId: 12, attempt: 2, workflowSha: sha, workflowRef: `${expected.repository}/${expected.workflowPath}@refs/heads/synthetic` },
   toolchain: { node: expected.node, vite: expected.vite, viteCli: 'vite/8.4.2 linux-x64 node-v24.24.0', lockSha256: digest('lock'), viteCliSha256: digest('cli') },
   checks: { typecheck: 0, vite: 0, artifact: 0, frozen: 1, candidate: 0 }, payload: payloadManifest(files) },
  run: { repository: { full_name: expected.repository, id: repoId }, head_repository: { full_name: expected.repository, id: repoId }, head_sha: sha,
   id: 12, run_attempt: 2, status: 'completed', path: expected.workflowPath, head_branch: 'synthetic', event: 'workflow_dispatch' },
  artifact: { id: 34, name: 'synthetic-build', expired: false, workflow_run: { id: 12, head_sha: sha, repository_id: repoId, head_repository_id: repoId }, digest: 'sha256:' + digest('zip'), created_at: '2026-12-14T12:01:00Z' },
   jobs: [
     {
       id: 45,
       url: "https://api.github.com/repos/qingran-meow/15class-history/actions/jobs/45",
       head_sha: sha,
   name: expected.jobName, run_id: 12, run_attempt: 2, runner_id: 99, runner_name: expected.runner.name,
   runner_group_id: 7, runner_group_name: expected.runner.groupName, labels: [...expected.runner.jobLabels], status: 'completed', conclusion: 'success',
   started_at: '2026-12-14T12:00:00Z', completed_at: '2026-12-14T12:02:00Z',
   steps: [{ name: expected.buildStep, conclusion: 'success' }, { name: expected.uploadStep, conclusion: 'success' }] }],
  commit: { sha, commit: { verification: { verified: true, reason: 'valid' }, tree: { sha: tree } } },
  registry: { id: 99, name: expected.runner.name, os: 'macos', ephemeral: false, labels: [
   { name: 'qingran-history-fixture', type: 'custom' }, { name: 'self-hosted', type: 'read-only' }] },
  sourceLockSha256: digest('lock'), zipSha256: digest('zip'), files,
 };
 return { expected, data };
}
test('synthetic binding never clears frozen gate, activates budget or approves stage/release', () => {
 const { data, expected } = fixture();
 assert.deepEqual(verifyBinding(data, expected), { status: 'ci_artifact_bound_not_stage_accepted', source: sha, runId: 12,
  attempt: 2, jobId: 45, runnerId: 99, runnerName: expected.runner.name, runnerScope: 'repository-dedicated', artifactId: 34,
  artifactZipSha256: digest('zip'), payloadRoot: 'dist/', payloadManifestSha256: payloadManifest(payloadFiles()).manifestSha256,
  payloadFileCount: 4, frozenGatePassed: false, recordedViteCliSha256: digest('cli'), viteCliDigestIndependentlyVerified: false,
  requiredChecksEvaluated: false, productionApproval: false, budgetActivation: false });
});
const corruptions = {
 'different source': d => d.run.head_sha = 'c'.repeat(40),
 'fork repository': d => d.run.head_repository.full_name = 'outsider/fork',
  "retired repository name": (d) =>
    (d.run.repository.full_name = "qingranawa/15class-history"),
  "other repository ID under current name": (d) => (d.run.repository.id = 99),
 'PR merge ref': d => d.run.event = 'pull_request',
 'stale attempt': d => d.run.run_attempt = 1,
 'queued job': d => d.jobs[0].runner_id = 0,
 'other positive runner ID': d => d.jobs[0].runner_id = 100,
 'plugin job with same runner ID': d => d.jobs[0].url = d.jobs[0].url.replace('15class-history/', '15class-history-plugin/'),
 'hosted runner name under same job': d => d.jobs[0].runner_name = 'GitHub Actions 1',
 'job group mismatch': d => d.jobs[0].runner_group_id = 8,
 'job labels mismatch': d => d.jobs[0].labels.push('other-label'),
 'registry unavailable': d => d.registry = null,
 'registry name mismatch': d => d.registry.name = 'other-repo-runner',
 'registry labels mismatch': d => d.registry.labels.pop(),
 'deregistered ephemeral pilot identity': d => d.registry.ephemeral = true,
 'artifact from another repo ID': d => d.artifact.workflow_run.repository_id = 99,
 'failed job': d => d.jobs[0].conclusion = 'failure',
 'missing real build step': d => d.jobs[0].steps[0].conclusion = 'skipped',
 'missing upload': d => d.jobs[0].steps.pop(),
 'duplicate build jobs': d => d.jobs.push(structuredClone(d.jobs[0])),
 'unsigned commit': d => d.commit.commit.verification.verified = false,
 'wrong tree': d => d.proof.source.tree = 'c'.repeat(40),
 'wrong key': d => d.proof.source.signer = 'B'.repeat(40),
 'expired artifact': d => d.artifact.expired = true,
 'prior-run artifact': d => d.artifact.workflow_run.id = 11,
 'prior-attempt artifact': d => d.artifact.created_at = '2026-12-14T11:01:00Z',
 'tampered ZIP': d => d.zipSha256 = digest('tampered'),
 'forged inventory': d => d.proof.payload.manifestSha256 = digest('other files'),
 'payload file modification': d => d.files[0].sha256 = digest('different bytes'),
 'envelope inside payload': d => d.files.push({ path: 'proof.json', bytes: 2, sha256: digest('{}') }),
 'case collision in payload': d => d.files.push({ path: 'INDEX.HTML', bytes: 4, sha256: digest('test') }),
 'lockfile differs from signed source': d => d.sourceLockSha256 = digest('another-lock'),
 'changed Vite CLI': d => d.proof.toolchain.viteCli = 'vite/99.0.0 fake',
 'toolchain version mismatch': d => d.proof.toolchain.node = 'v0.0.0',
 'candidate failed': d => d.proof.checks.candidate = 1,
 'frozen not executed': d => d.proof.checks.frozen = null,
 'production authorization forged': d => d.proof.productionApproval = true,
 'workflow revision mismatch': d => d.proof.execution.workflowSha = 'c'.repeat(40),
};
for (const [name, corrupt] of Object.entries(corruptions)) test(`reject ${name}`, () => {
 const { data, expected } = fixture(); corrupt(data); assert.throws(() => verifyBinding(data, expected));
});
test('missing, shared or cross-repository isolation evidence fails closed', () => {
 for (const patch of [{ reviewed: false }, { shared: true }, { repositoryId: 99 }, { runnerId: 100 }, { productionCredentials: true }]) {
  const { data, expected } = fixture(); Object.assign(expected.runner.isolation, patch);
  assert.throws(() => verifyBinding(data, expected), /isolation record/);
 }
});
test('local GPG status accepts only explicit approved signing/primary key, not trust text', () => {
 const status = `[GNUPG:] VALIDSIG ${signer} 2026-12-14 1797249600 0 4 0 1 10 00`;
 assert.equal(signedFingerprint(status, signer), signer);
 assert.throws(() => signedFingerprint(status, 'B'.repeat(40)));
 assert.throws(() => signedFingerprint(status + '\n[GNUPG:] EXPKEYSIG x', signer));
 assert.throws(() => signedFingerprint('Good signature', signer));
});
test('actual ZIP reader inspects bytes without extraction and rejects traversal/duplicate/symlink', () => {
 const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'history-provenance-synthetic-'));
 try {
  const zip = path.join(dir, 'synthetic.zip');
  const create = body => execFileSync('python3', ['-c', `import zipfile,sys\nwith zipfile.ZipFile(sys.argv[1],'w') as z:\n z.writestr('proof.json','{}')\n ${body}`, zip]);
  create("z.writestr('dist/index.html','test')");
  assert.deepEqual(readArchive(zip), { proof: {}, zipSha256: digest(fs.readFileSync(zip)), files: [{ path: 'index.html', bytes: 4, sha256: digest('test') }] });
  for (const name of ['../outside', 'dist/../outside', 'dist\\bad', '/dist/index.html', 'proof-data/', 'dist/proof.json', 'dist/a//b']) {
   create(`z.writestr(${JSON.stringify(name)},'bad')`); assert.throws(() => readArchive(zip));
  }
  create("z.writestr('proof.json','{}')"); assert.throws(() => readArchive(zip));
  create("i=zipfile.ZipInfo('dist/link');i.external_attr=0o120777<<16;z.writestr(i,'target')"); assert.throws(() => readArchive(zip));
 } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
test('optimized Python cannot disable archive entry validation', () => {
 const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'history-provenance-optimized-'));
 try {
  const zip = path.join(dir,'bad.zip');
  execFileSync('python3',['-c', "import zipfile,sys\nwith zipfile.ZipFile(sys.argv[1],'w') as z:\n z.writestr('proof.json','{}')\n z.writestr('dist/../bad','x')",zip]);
  const child = spawnSync(process.execPath,['--input-type=module','-e',
   `import {readArchive} from ${JSON.stringify(new URL('./business-ci-provenance.mjs',import.meta.url).href)}; readArchive(process.argv[1]);`,zip],
   { env: {...process.env, PYTHONOPTIMIZE:'2'}, encoding:'utf8' });
  assert.notEqual(child.status, 0); assert.match(child.stderr,/unsafe archive path/);
 } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
test('dist-only handoff verifies identical normalized inventory, rejects envelope or mutation', () => {
 const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'history-provenance-payload-'));
 try {
  const out = path.join(dir,'dist'); fs.mkdirSync(path.join(out,'.vite'),{recursive:true});
  for (const file of payloadEntries) fs.writeFileSync(path.join(out,file),'test');
  const expected = payloadManifest(payloadFiles()).manifestSha256;
  assert.equal(payloadManifest(payloadFiles().reverse()).manifestSha256, expected);
  const verified = verifyPayloadDirectory(out, expected);
  assert.equal(verified.status,'payload_bytes_verified_not_publish_approved');
  assert.equal(verified.productionApproval,false);
  fs.writeFileSync(path.join(dir,'proof.json'),'{}');
  assert.throws(() => verifyPayloadDirectory(dir,expected));
  fs.writeFileSync(path.join(out,'proof.json'),'{}');
  assert.throws(() => verifyPayloadDirectory(out,expected));
  fs.unlinkSync(path.join(out,'proof.json'));
  fs.writeFileSync(path.join(out,'index.html'),'changed');
  assert.throws(() => verifyPayloadDirectory(out,expected),/staging payload differs/);
 } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
test('CLI refuses a clean but unsigned synthetic checkout before install/build', () => {
 const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'history-provenance-cli-'));
 try {
  const repo = path.join(dir, 'repo');fs.mkdirSync(repo);fs.writeFileSync(path.join(repo, 'README'),'synthetic');
  const git = args => execFileSync('git', ['-C', repo, ...args], { encoding: 'utf8' }).trim();
  git(['init','-q']);git(['add','README']);git(['-c','user.name=Synthetic','-c','user.email=test@invalid.example','-c','commit.gpgsign=false','commit','-qm','synthetic']);
  const { expected } = fixture();expected.source=expected.workflowSha=git(['rev-parse','HEAD']);
  const config=path.join(dir,'expected.json');fs.writeFileSync(config,JSON.stringify(expected));
  const result=spawnSync(process.execPath,[new URL('./business-ci-provenance.mjs',import.meta.url).pathname,'build',repo,config,path.join(dir,'out')],{encoding:'utf8'});
  assert.equal(result.status,2);assert.match(result.stderr,/git signature verification failed/);assert.equal(fs.existsSync(path.join(dir,'out')),false);
 } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
