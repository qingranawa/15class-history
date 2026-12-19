# Explicit complete-business budget candidate

## 当前发布大小上限

`performance-release-budget.json` 为完整站点提供现行大小上限。依据提交
`5ccfce87b66714386073076d78197926cadc226f` 的 Node 24.24.0 实测，
为自托管宪章阅读器、PDFium、样式和压缩后的启动资源保留约 5% 余量。
浏览器匿名首页另按实际加载的脚本检查。历史候选和冻结基线仍由原校验器核对，
发布检查使用完整测量结果逐项对照现行上限。制品来源、完整性、必需入口和运行时版本检查保持启用。
修改上限时须记录实测来源并通过代码审查。大小检查通过不授予生产部署权限。

## Full business build profile (PR #26)

The integration branch wires the separately reviewed `complete-business-v1`
profile into both `npm run build` in frontend and the repository's
`npm run check:react-bundle-budget`. Its activation requires independent
review and a clean signed-source local retest. Use Node 24.24.0 and locked
Vite 8.4.2. The files below remain immutable historical evidence; the
`candidate-not-enabled` field belongs to that archival snapshot. The new
entry point fixes the exact snapshot and evaluator hashes, not a mutable
CLI override. Only ordinary JS (88,064 / 25,600 / 22,528 B), cumulative
dynamic path (193,536 / 67,584 / 59,392 B; raw/gzip/Brotli respectively)
and full finalized output (754,688 B) use the complete-business limits.
Anonymous, authenticated and other shared budgets remain frozen. Shell-only
history can still be evaluated with `npm run check:performance-budget:shell`.
This is not CI success, preview authorization or production approval. The
separate diagnostic and deployment guards remain unchanged. To roll back,
revert the profile wiring commit without rewriting history, then rebuild.

## Archived measurement and validation procedure (before integration)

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
