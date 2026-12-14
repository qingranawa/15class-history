/** Make the A build input from reviewed configuration + the real Actions context. */
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
export const REPOSITORY = 'qingranawa/15class-history';
export const REPOSITORY_ID = 1225666243;
export const PATH = '.github/workflows/history-candidate-provenance.yml';
export const BRANCH = 'codex/history-ci-provenance';
export const JOB = 'History exact-SHA diagnostic';
export const BUILD = 'Build exact-SHA provenance bundle';
export const UPLOAD = 'Upload exact-SHA diagnostic bundle';
export const NODE = 'v24.24.0';
export const VITE = '8.4.2';
const sha = /^[0-9a-f]{40}$/;
const sign = /^(?:[A-F0-9]{40}|[A-F0-9]{64})$/;
const label = /^qingran-history-formal-[a-z0-9-]+$/;
const runnerName = /^qingran-history-formal-[A-Za-z0-9_-]+$/;

export function expectations(env) {
  const require = (condition) => assert.ok(condition, 'unapproved context or runner record');
  require(env.GITHUB_ACTIONS === 'true' && env.GITHUB_REPOSITORY === REPOSITORY
    && env.GITHUB_REPOSITORY_ID === String(REPOSITORY_ID) && env.GITHUB_ACTOR === 'qingranawa'
    && env.GITHUB_TRIGGERING_ACTOR === 'qingranawa' && env.GITHUB_EVENT_NAME === 'push'
    && env.GITHUB_REF === 'refs/heads/' + BRANCH && env.GITHUB_REF_PROTECTED === 'true'
    && env.GITHUB_WORKFLOW_REF === REPOSITORY + '/' + PATH + '@refs/heads/' + BRANCH
    && env.GITHUB_SHA === env.GITHUB_WORKFLOW_SHA && env.GITHUB_SHA === env.APPROVED_SHA
    && sha.test(env.GITHUB_SHA ?? '') && sign.test(env.APPROVED_SIGNER ?? '')
    && env.RUNNER_ENVIRONMENT === 'self-hosted' && env.RUNNER_OS === 'macOS' && env.RUNNER_ARCH === 'X64'
    && label.test(env.DEDICATED_LABEL ?? '') && env.GITHUB_RUN_ATTEMPT === '1');
  require(/^[1-9][0-9]*$/.test(env.GITHUB_RUN_ID ?? '') && Number.isSafeInteger(Number(env.GITHUB_RUN_ID)));
  const runId = Number(env.GITHUB_RUN_ID);
  const r = JSON.parse(env.RUNNER_RECORD ?? '');
  require(r?.scope === 'repository-dedicated' && Number.isSafeInteger(r.id) && r.id > 0
    && runnerName.test(r.name ?? '') && r.name === env.RUNNER_NAME && /^macos$/i.test(r.os ?? '')
    && r.dedicatedLabel === env.DEDICATED_LABEL && Number.isSafeInteger(r.groupId) && r.groupId >= 0
    && typeof r.groupName === 'string' && (r.groupId === 0 || r.groupName.length !== 0)
    && Array.isArray(r.registryLabels) && r.registryLabels.length === 1 && r.registryLabels[0] === r.dedicatedLabel
    && Array.isArray(r.jobLabels) && r.jobLabels.length === 1 && r.jobLabels[0] === r.dedicatedLabel
    && r.isolation?.repositoryId === REPOSITORY_ID && r.isolation.runnerId === r.id
    && r.isolation.shared === false && r.isolation.productionCredentials === false && r.isolation.reviewed === true
    && /^[0-9a-f]{64}$/.test(r.isolation.recordSha256 ?? ''));
  return {
    repository: REPOSITORY, repositoryId: REPOSITORY_ID, source: env.GITHUB_SHA, signer: env.APPROVED_SIGNER,
    workflowSha: env.GITHUB_WORKFLOW_SHA, workflowPath: PATH, branch: BRANCH, node: NODE, vite: VITE,
    runId, attempt: 1, jobId: 0, artifactId: 0, artifactName: 'history-provenance-' + runId + '-1',
    jobName: JOB, buildStep: BUILD, uploadStep: UPLOAD, runner: r,
  };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    if (process.argv.length !== 3) throw new Error('invalid CLI arguments');
    writeFileSync(process.argv[2], JSON.stringify(expectations(process.env)) + '\n', { flag: 'wx', mode: 0o600 });
    console.log('Exact context matched; independent post-run verification still required.');
  } catch {
    console.error('HOLD: reviewed runner record, signed workflow context or output path is invalid.');
    process.exitCode = 2;
  }
}
