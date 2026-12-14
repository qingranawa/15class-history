#!/usr/bin/env python3
"""Offline History preflight consistency checks. Never deploys, merges, or accesses a database."""
from __future__ import annotations
import argparse
from datetime import datetime, timedelta, timezone
import hashlib
import json
from pathlib import Path, PurePosixPath
import re
import sys

REPOSITORY = 'qingranawa/15class-history'
PRODUCTION_PROJECT = '15class-history'
MODES = ('preview', 'merge', 'release', 'rollback')
UUID = re.compile(r'[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}', re.I)
SHA = re.compile(r'[0-9a-f]{40}')
DIGEST = re.compile(r'[0-9a-f]{64}')
NAME = re.compile(r'[a-z0-9][a-z0-9-]{1,56}[a-z0-9]')
MAX_JSON = 2 * 1024 * 1024
MAX_BYTES = 1024 * 1024 * 1024
MAX_FILES = 20000
POLICY = {
    'schema': 'history-preflight-policy-v1', 'repository': REPOSITORY,
    'candidate_sha': None, 'artifact_tree_sha256': None,
    'production_project': PRODUCTION_PROJECT, 'protected_d1': [],
    'preview_project': None, 'preview_branch': None, 'preview_d1': None,
    'preview_api_origin': None, 'rollback_deployment': None, 'rollback_sha': None,
}
EVIDENCE = {
    'schema': 'history-preflight-evidence-v1', 'repository': REPOSITORY,
    'observed_utc': None, 'candidate_sha': None,
    'production': {'project': PRODUCTION_PROJECT, 'branch': 'main', 'd1': {},
                   'auto_deploy': None, 'native_previews': None,
                   'legacy_deploy_workflows_disabled': None, 'gated_release_path_verified': None,
                   'canonical_deployment': None},
    'preview': {'project': None, 'environment': None, 'branch': None,
                'source_mode': None, 'production_branch': None, 'custom_domains': [],
                'production_d1': {}, 'preview_d1': {}, 'other_bindings_empty': None,
                'api_origin': None, 'no_production_proxy_routes': None,
                'synthetic_only': None, 'encrypted_signing_binding': None,
                'restricted_access_verified': None},
    'artifact': {'source_sha': None, 'tree_sha256': None, 'files': [],
                 'source_checkout_verified': None, 'toolchain_lock_verified': None,
                 'source_injection_verified': None, 'security_scan_passed': None,
                 'scan_tree_sha256': None, 'production_data_absent': None},
    'ci': {'repository': REPOSITORY, 'head_sha': None, 'run_id': None,
           'conclusion': None, 'required_checks_complete': None,
           'tested_tree_sha256': None},
    'stage_acceptance': {'ii': None, 'iii': None, 'iv': None, 'v': None, 'vi': None},
    'approval': {'operation': None, 'repository': REPOSITORY, 'subject_sha': None,
                 'target': None, 'approval_ref': None, 'expires_utc': None},
    'rollback': {'deployment_id': None, 'source_sha': None, 'environment': None,
                 'status': None, 'skipped': None, 'd1': {},
                 'encrypted_signing_binding': None, 'backend_contract_compatible': None,
                 'restores_database': None},
}


def canonical(value):
    return json.dumps(value, sort_keys=True, separators=(',', ':'), ensure_ascii=True).encode()


def matching(value, pattern):
    return isinstance(value, str) and pattern.fullmatch(value) is not None


def uuid(value):
    return matching(value, UUID) and value.replace('-', '') != '0' * 32


def mapping_ids(value):
    if not isinstance(value, dict) or not all(isinstance(k, str) and k and uuid(v) for k, v in value.items()):
        return None
    return {v.lower() for v in value.values()}


def stamp(value):
    if not isinstance(value, str) or not value.endswith('Z'):
        return None
    try:
        parsed = datetime.fromisoformat(value[:-1] + '+00:00')
        return parsed if parsed.utcoffset() == timedelta(0) else None
    except ValueError:
        return None


def exact_shape(value, template):
    if not isinstance(value, dict) or value.keys() != template.keys():
        return False
    return all(not isinstance(item, dict) or not item or exact_shape(value[key], item)
               for key, item in template.items())


def clean_path(value):
    if not isinstance(value, str) or not value or '\\' in value or '\x00' in value:
        return False
    path = PurePosixPath(value)
    return not path.is_absolute() and str(path) == value and all(x not in ('.', '..') for x in path.parts)


def verify_artifact(root, entries, expected):
    """Hash every regular file, rejecting extra/missing files and links. No file data printed."""
    errors = []
    if not isinstance(entries, list) or not entries or len(entries) > MAX_FILES:
        return ['ARTIFACT_FILE_LIST_INVALID']
    seen = set()
    for entry in entries:
        if not isinstance(entry, dict) or entry.keys() != {'path', 'sha256', 'bytes'}:
            return ['ARTIFACT_FILE_LIST_INVALID']
        if (not clean_path(entry['path']) or entry['path'] in seen or
                not matching(entry['sha256'], DIGEST) or type(entry['bytes']) is not int or entry['bytes'] < 0):
            return ['ARTIFACT_FILE_LIST_INVALID']
        seen.add(entry['path'])
    ordered = sorted(entries, key=lambda item: item['path'])
    if hashlib.sha256(canonical(ordered)).hexdigest() != expected:
        errors.append('ARTIFACT_MANIFEST_DIGEST_MISMATCH')
    if sum(item['bytes'] for item in entries) > MAX_BYTES:
        return errors + ['ARTIFACT_SIZE_LIMIT']
    if root is None:
        return errors + ['ARTIFACT_DIRECTORY_REQUIRED']
    root = Path(root)
    if root.is_symlink() or not root.is_dir():
        return errors + ['ARTIFACT_DIRECTORY_INVALID']
    actual = []
    total = 0
    # The root and all contents must be privately staged and not concurrently modified.
    try:
        for path in root.rglob('*'):
            if path.is_symlink():
                return errors + ['ARTIFACT_LINK_REJECTED']
            if path.is_dir():
                continue
            if not path.is_file():
                return errors + ['ARTIFACT_SPECIAL_FILE_REJECTED']
            size = path.stat().st_size
            total += size
            if total > MAX_BYTES or len(actual) >= MAX_FILES:
                return errors + ['ARTIFACT_SIZE_LIMIT']
            digest = hashlib.sha256()
            with path.open('rb') as stream:
                for chunk in iter(lambda: stream.read(1024 * 1024), b''):
                    digest.update(chunk)
            actual.append({'path': path.relative_to(root).as_posix(), 'sha256': digest.hexdigest(), 'bytes': size})
    except OSError:
        return errors + ['ARTIFACT_READ_FAILED']
    if sorted(actual, key=lambda item: item['path']) != ordered:
        errors.append('ARTIFACT_CONTENT_MISMATCH')
    return errors


def evaluate(policy, evidence, mode, artifact_dir, now=None):
    now = now or datetime.now(timezone.utc)
    if mode not in MODES or not exact_shape(policy, POLICY) or not exact_shape(evidence, EVIDENCE):
        return ['SCHEMA_INVALID']
    errors = []
    def check(condition, code):
        if not condition:
            errors.append(code)
    p, e = policy, evidence
    check(p['schema'] == POLICY['schema'] and e['schema'] == EVIDENCE['schema'], 'SCHEMA_VERSION_INVALID')
    check(p['repository'] == e['repository'] == REPOSITORY, 'REPOSITORY_MISMATCH')
    check(p['production_project'] == e['production']['project'] == PRODUCTION_PROJECT and
          e['production']['branch'] == 'main', 'PRODUCTION_IDENTITY_MISMATCH')
    check(matching(p['candidate_sha'], SHA) and e['candidate_sha'] == p['candidate_sha'], 'CANDIDATE_SHA_MISMATCH')
    when = stamp(e['observed_utc'])
    check(when is not None and -timedelta(minutes=2) <= now - when <= timedelta(minutes=30), 'EVIDENCE_STALE_OR_INVALID')
    protected = p['protected_d1']
    check(isinstance(protected, list) and bool(protected) and all(uuid(x) for x in protected), 'PROTECTED_D1_INVENTORY_INVALID')
    protected = {x.lower() for x in protected if uuid(x)} if isinstance(protected, list) else set()
    prod = mapping_ids(e['production']['d1'])
    check(prod is not None and bool(prod) and prod <= protected, 'PRODUCTION_D1_INVENTORY_MISMATCH')
    approval = e['approval']
    target = p['preview_project'] if mode == 'preview' else (p['rollback_deployment'] if mode == 'rollback' else PRODUCTION_PROJECT)
    subject = p['rollback_sha'] if mode == 'rollback' else p['candidate_sha']
    expiry = stamp(approval['expires_utc'])
    check(approval['operation'] == mode and approval['repository'] == REPOSITORY and
          approval['subject_sha'] == subject and isinstance(subject, str) and
          approval['target'] == target and isinstance(target, str) and
          isinstance(approval['approval_ref'], str) and bool(approval['approval_ref'].strip()) and
          expiry is not None and now <= expiry <= now + timedelta(days=1), 'SCOPED_APPROVAL_MISSING_OR_INVALID')
    if mode == 'rollback':
        roll = e['rollback']
        check(uuid(p['rollback_deployment']) and roll['deployment_id'] == p['rollback_deployment'], 'ROLLBACK_DEPLOYMENT_MISMATCH')
        check(matching(p['rollback_sha'], SHA) and roll['source_sha'] == p['rollback_sha'], 'ROLLBACK_SOURCE_MISMATCH')
        check(roll['environment'] == 'production' and roll['status'] == 'success' and roll['skipped'] is False,
              'ROLLBACK_NOT_SUCCESSFUL_PRODUCTION')
        check(mapping_ids(roll['d1']) is not None and roll['d1'] == e['production']['d1'], 'ROLLBACK_D1_MISMATCH')
        check(roll['encrypted_signing_binding'] is True and roll['backend_contract_compatible'] is True and
              roll['restores_database'] is False, 'ROLLBACK_BACKEND_OR_SECRET_UNVERIFIED')
    else:
        art, ci = e['artifact'], e['ci']
        check(matching(p['artifact_tree_sha256'], DIGEST) and art['tree_sha256'] == p['artifact_tree_sha256'] and
              art['source_sha'] == p['candidate_sha'], 'ARTIFACT_IDENTITY_MISMATCH')
        check(all(art[x] is True for x in ('source_checkout_verified', 'toolchain_lock_verified',
              'source_injection_verified', 'security_scan_passed', 'production_data_absent')) and
              art['scan_tree_sha256'] == p['artifact_tree_sha256'], 'ARTIFACT_PROVENANCE_OR_SCAN_UNVERIFIED')
        errors += verify_artifact(artifact_dir, art['files'], p['artifact_tree_sha256'])
        check(ci['repository'] == REPOSITORY and ci['head_sha'] == p['candidate_sha'] and
              type(ci['run_id']) is int and ci['run_id'] > 0 and ci['conclusion'] == 'success' and
              ci['required_checks_complete'] is True and ci['tested_tree_sha256'] == p['artifact_tree_sha256'],
              'FORMAL_CI_NOT_SAME_CANDIDATE_AND_ARTIFACT')
        required = ('ii', 'iii', 'iv', 'v') if mode == 'preview' else ('ii', 'iii', 'iv', 'v', 'vi')
        check(all(e['stage_acceptance'][x] is True for x in required), 'STAGE_EXIT_NOT_ACCEPTED')
    if mode == 'preview':
        target = e['preview']
        check(matching(p['preview_project'], NAME) and p['preview_project'] != PRODUCTION_PROJECT and
              target['project'] == p['preview_project'], 'PREVIEW_PROJECT_NOT_DEDICATED')
        check(matching(p['preview_branch'], NAME) and
              p['preview_branch'] not in ('main', 'reserved-no-deploy') and
              target['branch'] == p['preview_branch'] and target['environment'] == 'preview', 'PREVIEW_REF_OR_ENVIRONMENT_INVALID')
        check(target['source_mode'] == 'direct-upload' and target['production_branch'] == 'reserved-no-deploy' and
              target['custom_domains'] == [], 'PREVIEW_RELEASE_SURFACE_NOT_ISOLATED')
        pp, pv = mapping_ids(target['production_d1']), mapping_ids(target['preview_d1'])
        check(uuid(p['preview_d1']) and p['preview_d1'].lower() not in protected and pp == set() and
              pv is not None and not (pv & protected) and
              target['preview_d1'] == {'DB': p['preview_d1']}, 'PREVIEW_D1_NOT_ISOLATED')
        expected_origin = ('https://' + p['preview_branch'] + '.' + p['preview_project'] + '.pages.dev'
                           if matching(p['preview_project'], NAME) and matching(p['preview_branch'], NAME) else None)
        check(p['preview_api_origin'] == expected_origin and expected_origin is not None and
              target['api_origin'] == expected_origin and target['no_production_proxy_routes'] is True and
              target['other_bindings_empty'] is True, 'PREVIEW_API_OR_OTHER_BINDINGS_UNSAFE')
        check(all(target[x] is True for x in ('synthetic_only', 'encrypted_signing_binding', 'restricted_access_verified')),
              'PREVIEW_DATA_AUTH_OR_ACCESS_UNVERIFIED')
    else:
        original = e['production']
        check(original['auto_deploy'] is False and original['native_previews'] == 'none' and
              original['legacy_deploy_workflows_disabled'] is True and original['gated_release_path_verified'] is True,
              'UNCONTROLLED_DEPLOYMENT_PATH')
    return list(dict.fromkeys(errors))


def read_json(path):
    # Strict syntax: no duplicate keys, no NaN, no echo of potentially sensitive values.
    def object_pairs(pairs):
        result = {}
        for key, value in pairs:
            if key in result:
                raise ValueError('duplicate JSON key')
            result[key] = value
        return result
    with Path(path).open('rb') as stream:
        data = stream.read(MAX_JSON + 1)
    if len(data) > MAX_JSON:
        raise ValueError('oversized metadata')
    return json.loads(data, object_pairs_hook=object_pairs,
                      parse_constant=lambda _: (_ for _ in ()).throw(ValueError('non-finite JSON')))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('mode', choices=MODES)
    parser.add_argument('--policy', required=True)
    parser.add_argument('--evidence', required=True)
    parser.add_argument('--artifact-dir')
    args = parser.parse_args()
    try:
        errors = evaluate(read_json(args.policy), read_json(args.evidence), args.mode, args.artifact_dir)
    except (OSError, UnicodeError, ValueError, TypeError, OverflowError, RecursionError):
        print(json.dumps({'result': 'HOLD', 'blockers': ['INPUT_UNREADABLE_OR_INVALID'], 'authorizes_execution': False}))
        return 2
    print(json.dumps({'result': 'HOLD' if errors else 'OFFLINE_PRECHECK_OK',
                      'mode': args.mode, 'blockers': errors, 'authorizes_execution': False}))
    return 1 if errors else 0


if __name__ == '__main__':
    sys.exit(main())
