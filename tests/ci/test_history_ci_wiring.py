"""Focused offline candidate simulation. No GitHub Actions or Mac execution."""
from copy import deepcopy
from datetime import datetime, timedelta, timezone
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[2]
SCRIPTS = ROOT / 'scripts/ci'
sys.path.insert(0, str(SCRIPTS))
import history_release_guard as g
spec = importlib.util.spec_from_file_location('handoff', SCRIPTS / 'verify-history-ci-handoff.py')
handoff = importlib.util.module_from_spec(spec)
spec.loader.exec_module(handoff)
SHA = 'a' * 40
REPO = g.REPOSITORY
BRANCH = 'codex/history-ci-provenance'
WF = '.github/workflows/history-candidate-provenance.yml'
LABEL = 'qingran-history-formal-synthetic'


def context():
    runner = dict(id=42, name=LABEL, scope='repository-dedicated', os='macOS', groupId=1, groupName='Synthetic',
                  dedicatedLabel=LABEL, jobLabels=[LABEL], registryLabels=[LABEL],
                  isolation=dict(repositoryId=1225666243, runnerId=42, shared=False,
                                 productionCredentials=False, reviewed=True, recordSha256='b'*64))
    return dict(GITHUB_ACTIONS='true', GITHUB_REPOSITORY=REPO, GITHUB_REPOSITORY_ID='1225666243',
                GITHUB_ACTOR='qingranawa', GITHUB_TRIGGERING_ACTOR='qingranawa', GITHUB_EVENT_NAME='push',
                GITHUB_REF='refs/heads/'+BRANCH, GITHUB_REF_PROTECTED='true',
                GITHUB_WORKFLOW_REF=f'{REPO}/{WF}@refs/heads/{BRANCH}', GITHUB_SHA=SHA, GITHUB_WORKFLOW_SHA=SHA,
                APPROVED_SHA=SHA, APPROVED_SIGNER='A'*40, RUNNER_ENVIRONMENT='self-hosted',
                RUNNER_OS='macOS', RUNNER_ARCH='X64', RUNNER_NAME=LABEL, DEDICATED_LABEL=LABEL,
                GITHUB_RUN_ID='99', GITHUB_RUN_ATTEMPT='1', RUNNER_RECORD=json.dumps(runner))


class WiringTest(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.dir = Path(temp.name)

    def prepare(self, data, output):
        env = {'PATH': os.environ['PATH'], **data}
        return subprocess.run(['node', str(SCRIPTS/'history-ci-expectations.mjs'), str(output)],
                              env=env, capture_output=True, text=True, timeout=10)

    def test_actual_build_adapter_cli_makes_exact_A_contract(self):
        target = self.dir/'policy.json'
        run = self.prepare(context(),target)
        self.assertEqual(run.returncode,0,run.stderr)
        record = json.loads(target.read_text())
        self.assertEqual((record['source'],record['workflowSha'],record['workflowPath']), (SHA,SHA,WF))
        self.assertEqual((record['runId'],record['attempt'],record['jobId'],record['artifactId']), (99,1,0,0))
        self.assertEqual(record['artifactName'],'history-provenance-99-1')
        self.assertEqual(record['runner']['registryLabels'],[LABEL])
        self.assertEqual(record['runner']['os'],'macOS')
        self.assertEqual(self.prepare(context(),target).returncode,2)

    def test_actual_adapter_refuses_unsafe_execution_contexts(self):
        for key,value in [('GITHUB_REPOSITORY','fork/15class-history'),('GITHUB_REPOSITORY_ID','0'),
                          ('GITHUB_REF_PROTECTED','false'),('GITHUB_EVENT_NAME','pull_request'),
                          ('GITHUB_REF','refs/heads/main'),('GITHUB_WORKFLOW_SHA','b'*40),
                          ('GITHUB_TRIGGERING_ACTOR','external'),('GITHUB_RUN_ATTEMPT','2'),
                          ('APPROVED_SHA','b'*40),('RUNNER_NAME','qingran-plugin'),
                          ('DEDICATED_LABEL','self-hosted'),('RUNNER_ARCH','ARM64')]:
            with self.subTest(key=key):
                env=context(); env[key]=value; target=self.dir/'bad.json'
                self.assertEqual(self.prepare(env,target).returncode,2)
                self.assertFalse(target.exists())
        for field,value in [('registryLabels',[LABEL,'self-hosted']),('isolation',{'productionCredentials':True}),('os','online'),('os','unknown')]:
            with self.subTest(field=field):
                env=context(); runner=json.loads(env['RUNNER_RECORD']); runner[field]=value
                env['RUNNER_RECORD']=json.dumps(runner)
                self.assertEqual(self.prepare(env,self.dir/'bad.json').returncode,2)

    def fixture(self):
        artifact=self.dir/'staged-dist'; artifact.mkdir()
        (artifact/'index.html').write_bytes(b'synthetic only')
        files=[{'path':'index.html','bytes':14,'sha256':hashlib.sha256(b'synthetic only').hexdigest()}]
        digest=hashlib.sha256(g.canonical(files)).hexdigest()
        now=datetime.now(timezone.utc)
        utc=lambda t:t.isoformat().replace('+00:00','Z')
        prod='11111111-1111-1111-1111-111111111111'; prev='22222222-2222-2222-2222-222222222222'
        p,e=deepcopy(g.POLICY),deepcopy(g.EVIDENCE)
        p.update(candidate_sha=SHA,artifact_tree_sha256=digest,protected_d1=[prod],
                 preview_project='history-synthetic-only',preview_branch='stage-six-preview',
                 preview_d1=prev,preview_api_origin='https://stage-six-preview.history-synthetic-only.pages.dev')
        e.update(candidate_sha=SHA,observed_utc=utc(now))
        e['production'].update(d1={'DB':prod})
        e['preview'].update(project=p['preview_project'],environment='preview',branch=p['preview_branch'],
                            source_mode='direct-upload',production_branch='reserved-no-deploy',production_d1={},
                            preview_d1={'DB':prev},other_bindings_empty=True,api_origin=p['preview_api_origin'],
                            no_production_proxy_routes=True,synthetic_only=True,encrypted_signing_binding=True,
                            restricted_access_verified=True)
        e['artifact'].update(source_sha=SHA, tree_sha256=digest, files=files, source_checkout_verified=True,
                             toolchain_lock_verified=True, source_injection_verified=True, security_scan_passed=True,
                             scan_tree_sha256=digest, production_data_absent=True)
        e['ci'].update(head_sha=SHA,run_id=7,conclusion='success',required_checks_complete=True,tested_tree_sha256=digest)
        for stage in e['stage_acceptance']: e['stage_acceptance'][stage]=True
        e['approval'].update(operation='preview',subject_sha=SHA,target=p['preview_project'],
                             approval_ref='NON-APPROVAL-SYNTHETIC',expires_utc=utc(now+timedelta(minutes=5)))
        a=dict(repository=REPO,source=SHA,workflowSha=SHA,runId=99,attempt=1,jobId=7,artifactId=8)
        result=dict(status='ci_artifact_bound_not_stage_accepted',source=SHA,runId=99,attempt=1,jobId=7,artifactId=8,
                    payloadRoot='dist/',artifactZipSha256='c'*64,payloadManifestSha256='d'*64,payloadFileCount=1,
                    productionApproval=False,requiredChecksEvaluated=False,frozenGatePassed=True)
        checked=dict(status='payload_bytes_verified_not_publish_approved',payloadManifestSha256='d'*64,
                     payloadFileCount=1,productionApproval=False)
        paths=dict(archive=self.dir/'synthetic.zip',artifact_dir=artifact)
        for name,value in [('policy',p),('evidence',e),('a_expectations',a)]:
            paths[name]=self.dir/(name+'.json'); paths[name].write_text(json.dumps(value))
        return paths,e,result,checked

    def test_bridge_receipts_only_in_synthetic_validation(self):
        paths,e,a,b=self.fixture()
        calls=[]
        def read(mode,*args):
            calls.append((mode,args))
            return a if mode=='verify' else b
        self.assertEqual(handoff.preflight('preview',paths,read_a=read),[])
        self.assertEqual(calls,[('verify',(paths['archive'],paths['a_expectations'])),
                                ('verify-payload',(paths['artifact_dir'],'d'*64))])
        calls.clear();a['frozenGatePassed']=False
        self.assertEqual(handoff.preflight('preview',paths,read_a=read),['UNCHANGED_FROZEN_GATE_NOT_PASSED'])
        self.assertEqual(len(calls),1)
        a['frozenGatePassed']=True
        b['payloadManifestSha256']='e'*64
        self.assertEqual(handoff.preflight('preview',paths,read_a=read),['STAGED_DIST_NOT_SAME_CI_PAYLOAD'])
        b['payloadManifestSha256']='d'*64
        e['ci']['required_checks_complete']=False;paths['evidence'].write_text(json.dumps(e))
        self.assertIn('FORMAL_CI_NOT_SAME_CANDIDATE_AND_ARTIFACT',handoff.preflight('preview',paths,read_a=read))
        e['ci']['required_checks_complete']=True;paths['evidence'].write_text(json.dumps(e))
        paths['artifact_dir'].joinpath('index.html').write_bytes(b'other bytes')
        self.assertIn('ARTIFACT_CONTENT_MISMATCH',handoff.preflight('preview',paths,read_a=read))

    def test_actual_bridge_cli_rejects_mixed_source_before_GitHub(self):
        paths,_,_,_=self.fixture()
        record=json.loads(paths['a_expectations'].read_text());record.update(source='b'*40,workflowSha='b'*40)
        paths['a_expectations'].write_text(json.dumps(record))
        args=[item for key,p in paths.items() for item in ('--'+key.replace('_','-'),str(p))]
        result=subprocess.run([sys.executable,str(SCRIPTS/'verify-history-ci-handoff.py'),'preview',*args],
                              capture_output=True,text=True,timeout=10)
        self.assertEqual(result.returncode,1)
        self.assertEqual(json.loads(result.stdout),{'result':'HOLD','blockers':['A_B_APPROVED_SOURCE_MISMATCH'],
                                                   'authorizes_execution':False,'stage_acceptance':False})


if __name__ == '__main__':
    unittest.main(verbosity=2)
