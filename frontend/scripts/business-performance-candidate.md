# Explicit complete-business budget candidate

On 2026-12-14 at 17:03:24 (Asia/Shanghai), the maintainer approved validating
the independent complete-business candidate and its three upper limits in
principle. This is **not enabled** as a release gate. Do not add this command
to npm scripts, CI, Pages or deployment steps until a separate authorization.
The original frozen shell file, its historical reports and its checker remain
the only existing checks; a candidate pass cannot clear them or grant release
approval. Do not submit a shell artifact as a complete-business artifact.

From `frontend/` of an isolated checkout, build into `dist/`. Finalize with
the existing artifact scanner and the known source SHA. Then invoke explicitly:

```sh
GITHUB_SHA="$FULL_SHA" node scripts/scan-artifact.mjs --finalize
node scripts/check-business-performance-candidate.mjs --candidate --expect-source "$FULL_SHA"
```

The verifier reuses the unmodified asset graph calculator in report mode,
runs the original finalized-artifact scanner and hash verification, verifies
the exact source marker, checks identity of the historical records and tools,
requires the named business entries and the two nested protected paths, and
retains all unchanged shared shell and authentication startup limits. The
only three replaced limit groups **inside this explicitly invoked candidate**
are maximum ordinary async JS, ordinary nested asset path and total finalized
output; gzip (level 9) and Brotli (Node defaults) are corresponding local
artifact sizes, not actual wire transfer. The full output includes the Vite
manifest and finalization files. Device/role end-to-end readiness and runtime
shell CWV are not established by this structural command.

Exit 0 means this candidate calculation is within its limits, 1 means limits
were exceeded, and 2 means missing proof, scope or an invalid invocation.
No result certifies a production deployment. For negative checks, use copies
of the dist in an isolated checkout: remove a manifest-referenced chunk and
re-finalize (missing graph item), remove a required dynamic path and
re-finalize (wrong profile), or append an inert comment to a counted
oversize chunk and re-finalize (explicit limit breach). Do not modify an
actual deployment artifact to test these cases.

## Future optional self-hosted monitoring

When a real, approved repository Runner is available, keep seven-scene
monitoring independent of this candidate and current required checks. First
produce the pinned synthetic report in an isolated loopback/browser profile;
only then run `node scripts/report-phase4-business-alerts.mjs <report.json>`
and retain both JSON outputs as diagnostic artifacts. Surface `alerts` and
`not_comparable` distinctly in the job summary, never count either as a passed
release test. No workflow is added here. The current intercepted profiler is
a cold/same-session diagnostic: Playwright routing disables HTTP caching.
For warm revisits use a non-intercepted local fixture HTTP server, repeated
visits in the same fresh profile, and prove a fingerprinted asset is actually
served from browser cache with a no-store control.
