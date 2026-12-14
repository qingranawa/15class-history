# Signed source and Actions artifact binding: review candidate

This opt-in diagnostic tool preserves the frozen budget, business candidate,
seven warning-only route measurements and required checks. It adds no workflow,
production action or approval. A build/verification success is not a green
required check. A failed old frozen gate remains `frozenGatePassed: false`.

## Independent trust inputs

A maintainer reviews the exact signed source and the same-commit, non-reusable
workflow revision. A separate expectations file is supplied by that trust
entry point; it is never supplied by `proof.json` or the candidate archive.
Fill the observed values in the fixture-shaped example in the test file:

- `repository` = `qingranawa/15class-history`, `repositoryId` = `1225666243`,
  `source` = `workflowSha` = full reviewed SHA; `signer` = approved full GPG
  primary/signing fingerprint; exact `workflowPath`, `branch`, Node and Vite.
- Actual `runId`, `attempt`, `jobId`, `artifactId`, `artifactName`, `jobName`,
  `buildStep`, `uploadStep`. Build does not consume future job/artifact IDs;
  verification requires positive IDs obtained independently from GitHub.
- `runner`: exact ID, name, OS, job group ID/name (as observed), job label set,
  registry label set, custom History-only scheduling label, and
  `scope: "repository-dedicated"`. `runner.isolation` binds the same repository
  ID and runner ID to `shared: false`, `productionCredentials: false`,
  `reviewed: true` and the SHA-256 of the reviewed isolation record. The
  maintainer separately retains the actual approved record, including machine
  account/workdir isolation, credential policy, allowed workflow and review.
  A placeholder record, guessed group, missing runner or borrowed ID does not
  qualify. The verifier does not inspect the host or create an isolation claim.

The verify entry point independently reads the exact repository/attempt's job,
run and same-repository runner registry via the official [GitHub jobs API][jobs]
and [repository runner API][runners]. It checks full repo name and numeric ID,
job ID/URL/SHA, runner ID/name/group, job labels, exact current registry identity,
non-ephemeral status and the custom label. Registry absence, lack of permission,
label/group mismatch, a hosted runner and the already deregistered pilot all
fail closed. A same-numbered plugin Runner cannot supply this registry identity.
The registry API may require repository Administration **read** permission;
minimum access belongs to the independent verification process, not the runner
or archive. A historical proof cannot establish current availability or host
isolation; the approved record and trusted host remain separate requirements.

## Execution and handoff

```sh
node frontend/scripts/business-ci-provenance.mjs build /clean/checkout /approved/expectations.json /outside/new-evidence
# Upload only /outside/new-evidence/bundle through the reviewed artifact action.
node frontend/scripts/business-ci-provenance.mjs verify /downloaded/artifact.zip /approved/expectations.json
node frontend/scripts/business-ci-provenance.mjs verify-payload /isolated/dist-contents VERIFIED_PAYLOAD_MANIFEST_SHA256
```

**Build:** Verify the clean exact Git HEAD and GPG key, check self-hosted Actions
identity, install from the source lockfile, invoke the installed Vite CLI, run
strict typecheck, finalization/scanning, old budget and explicit business
candidate. The build bundle is `proof.json` plus `dist/**`, including `.vite`.
Logs stay outside the upload. Use only the approved public key, no signing keys.
Actual CLI version and CLI digest are **build-side records**; the verifier
checks the CLI version matches and the recorded digest has the proper form,
but does not independently authenticate that executable digest. The committed
lockfile digest is separately fetched and checked from the exact signed SHA.

**Verify:** GitHub's artifact SHA-256 must match the bytes read into a single
private buffer; that exact buffer is sent to the ZIP reader. File paths,
file types, duplicate entries, archive and expanded limits are checked by
explicit rejection that Python optimization cannot disable. No archive path
is extracted by this CLI. Job freshness and artifact ownership are separately
validated. Schema v2 binds the complete normalized payload and doesn't accept
older proofs that lack the dist-only digest.

**A→B:** Pass `artifactZipSha256`, `payloadRoot: "dist/"`,
`payloadManifestSha256` and `payloadFileCount` from trusted `verify` output.
`payloadManifestSha256` hashes the UTF-8 JSON representation of
`["history-release-payload-v1", [[relativePath, rawBytes, fileSha256], …]]`,
sorted lexicographically by path; it covers **every** finalized payload file
including the `.vite` manifest and scan/approval metadata. No file is named
relative to the archive root. Only verified `dist/` content enters the freshly
isolated staging directory. Do not place `proof.json`, the ZIP, logs or any
other envelope in that directory. Recompute its entire inventory immediately
before use via `verify-payload`; keep the staging directory private and
unchanged. A digest for the envelope or successful `verify-payload` cannot
approve publication. Have the release coordinator separately verify all real
required check runs, current stage exits, approvals, environment isolation and
rollback evidence. `requiredChecksEvaluated` is explicitly false here.

## Scope and observed validation

`node --test frontend/scripts/business-ci-provenance.test.mjs` passes 44 focused
synthetic cases, including same-numbered plugin/incorrect runner and missing
registry, optimization-enabled ZIP rejection, single-buffer ZIP digest,
standalone payload acceptance and rejection when the envelope or changed
bytes enter staging. The actual CLI rejects a clean unsigned checkout before
installation. These are not production data or formal CI evidence.

There is no formal History runner approved/online for this candidate and no
real #25 CI artifact verified here. The historical backend one-shot result is
not valid for this candidate. B's workflow, signed source, effective budget,
formal CI, minimum-browser/real-device checks, isolated preview and release
approval are still separate. No app/browser measurement was repeated.

[jobs]: https://docs.github.com/en/rest/actions/workflow-jobs
[runners]: https://docs.github.com/en/rest/actions/self-hosted-runners#get-a-self-hosted-runner-for-a-repository
