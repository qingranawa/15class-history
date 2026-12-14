#!/usr/bin/env python3
"""On a trusted coordinator: bind the same A-verified dist bytes to B's offline policy."""
import argparse
import json
from pathlib import Path
import subprocess
import sys
import history_release_guard as guard

ROOT = Path(__file__).resolve().parents[2]
A = ROOT / 'frontend/scripts/business-ci-provenance.mjs'
CANDIDATE_MODES = ('preview', 'merge', 'release')


def ask_a(mode, *args):
    result = subprocess.run(['node', str(A), mode, *map(str, args)], capture_output=True,
                            timeout=120, check=False, text=True)
    if result.returncode:
        raise ValueError('independent A provenance verification failed')
    return json.loads(result.stdout)


def preflight(mode, inputs, read_a=ask_a):
    expected = guard.read_json(inputs['a_expectations'])
    policy = guard.read_json(inputs['policy'])
    evidence = guard.read_json(inputs['evidence'])
    if not isinstance(expected, dict) or not guard.exact_shape(policy, guard.POLICY):
        return ['APPROVED_INPUT_SCHEMA_INVALID']
    if (mode not in CANDIDATE_MODES or expected.get('repository') != guard.REPOSITORY
            or expected.get('source') != policy.get('candidate_sha')
            or expected.get('source') != expected.get('workflowSha')
            or not guard.matching(expected.get('source'), guard.SHA)):
        return ['A_B_APPROVED_SOURCE_MISMATCH']
    receipt = read_a('verify', inputs['archive'], inputs['a_expectations'])
    if not isinstance(receipt, dict) or (
        receipt.get('status') != 'ci_artifact_bound_not_stage_accepted'
        or receipt.get('source') != expected['source']
        or any(type(receipt.get(key)) is not int or receipt[key] <= 0
               or receipt[key] != expected.get(key)
               for key in ('runId', 'attempt', 'jobId', 'artifactId'))
        or receipt.get('payloadRoot') != 'dist/'
        or not guard.matching(receipt.get('artifactZipSha256'), guard.DIGEST)
        or not guard.matching(receipt.get('payloadManifestSha256'), guard.DIGEST)
        or receipt.get('productionApproval') is not False
        or receipt.get('requiredChecksEvaluated') is not False
    ):
        return ['A_RECEIPT_NOT_SAME_REVIEWED_BUILD']
    if receipt.get('frozenGatePassed') is not True:
        return ['UNCHANGED_FROZEN_GATE_NOT_PASSED']
    manifest = receipt['payloadManifestSha256']
    payload = read_a('verify-payload', inputs['artifact_dir'], manifest)
    if not isinstance(payload, dict) or (
        payload.get('status') != 'payload_bytes_verified_not_publish_approved'
        or payload.get('payloadManifestSha256') != manifest
        or type(payload.get('payloadFileCount')) is not int
        or payload['payloadFileCount'] <= 0
        or payload['payloadFileCount'] != receipt.get('payloadFileCount')
        or payload.get('productionApproval') is not False
    ):
        return ['STAGED_DIST_NOT_SAME_CI_PAYLOAD']
    # B still recomputes its own approved digest against the very same directory.
    # Never derive its CI, stage, deployment or approval evidence from A's receipt.
    return guard.evaluate(policy, evidence, mode, inputs['artifact_dir'])


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('mode', choices=CANDIDATE_MODES)
    for key in ('archive', 'a-expectations', 'policy', 'evidence', 'artifact-dir'):
        parser.add_argument('--' + key, required=True, type=Path)
    args = vars(parser.parse_args())
    try:
        errors = preflight(args['mode'], args)
    except (OSError, ValueError, UnicodeError, TypeError, RecursionError, subprocess.TimeoutExpired):
        errors = ['INDEPENDENT_VERIFICATION_FAILED_OR_INPUT_INVALID']
    print(json.dumps({'result': 'HOLD' if errors else 'OFFLINE_PRECHECK_OK',
                      'blockers': errors, 'authorizes_execution': False, 'stage_acceptance': False}))
    return int(bool(errors))


if __name__ == '__main__':
    sys.exit(main())
