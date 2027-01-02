# Phase 4 surface diagnostics

This is a supplement, not a replacement, for performance-budget.json, the static
manifest closure, aggregate output, or 5 cold/warm shell samples. Do not replace
or relax any of those existing gates with this report.

1. With dependencies and the intended production build already present, from
   frontend run npm exec vite preview -- --host 127.0.0.1 --port 4192 --strictPort.
   Use the built dist, not a Vite development server. This run serves no real API.
2. Run node scripts/measure-phase4-surfaces.mjs scripts/phase4-surfaces.synthetic.json /tmp/phase4-surfaces.json dist.
   Set PHASE4_MEASURE_ORIGIN to change the loopback port. Remove or use a fresh
   output path before a run so a failed run cannot be mistaken for new evidence.
3. Report source SHA, browser version, build command and output together. A
   failed readiness assertion/mock means no accepted measurement for that run.

Every scene starts in a fresh browser context. The initial phase reaches a
named visible baseline. Public actions start from the populated public home;
site/account/editorial actions use seeded site identity; the admin scene has
only an admin credential, so starting on site login does not authenticate the
site scope. These are synthetic authenticated navigation measurements, not
authentication latency measurements. The action phase reaches its own named
visible landmark. visibleMs is the runner's elapsed time until that check
passes; it is neither FCP/LCP nor a production p75. Assets are collected through
network quiescence after each landmark, not inferred from the visible timestamp.

A successful same-origin JS/CSS pathname is counted once per context, including
browser-requested preloads. Initial and action are disjoint sets; their sum is the
scene's loaded JS/CSS. Shared chunks can legitimately appear in multiple scenes;
do not add their totals. Use the file lists to compute an intersection or union.
The measured local files provide raw, gzip level 9, and default Node Brotli sizes;
these are not server wire bytes. Route interception disables HTTP cache; this is
not a warm navigation benchmark. HTML, media and the whole artifact are not in
scene totals. The existing Vite manifest and artifact checks cover those layers.

All API requests are fulfilled from explicit synthetic GET fixtures. Non-GET API
requests and external traffic are blocked. Confirm narrower permissions and
alternate panels with additional separate fixture scenes rather than declaring
every admin/editorial tab measured by the dashboard/own biography scene.

## Version 2 diagnostics

Keep five fresh contexts per scenario for byte comparability. Each result retains
all asset paths and raw/gzip/Brotli sizes for initial and action, plus an ownership
ledger: assets initial in all scenes, initial in only some scenes, seen only on
actions across several scenes, seen only on one scene's action, and the complete
observed union. The four ownership buckets are mutually exclusive. Paths fetched
before an action are not charged to it again. The existing artifact graph is
still necessary for static, nested, or unvisited dependencies.

The profiler also records the browser time to the named visible landmark, FCP
and the last LCP candidate only for a document navigation, the largest
layout-shift window within the observed phase (excluding recent input), and
observed long-task time. Unsupported measurements are null. The asset
quiescence window is diagnostic; a same-document navigation does not become a
new FCP or LCP. These are synthetic samples, not field Core Web Vitals or a
substitute for real low-end mobile, Safari, or cold/warm release checks.

Keep byte proposals specific to the measured route, profile and compression.
Absolute anonymous/credential shell caps and the frozen foundation history are
independent. Validate reproducibility and obtain maintainer approval before
adopting any distinct business budget; this script installs no budget or release
exception.

## Approved report-only regression alerts

On 2026-12-14 at 16:49:23 (Asia/Shanghai), the maintainer approved the seven
business-scene alert lines in `phase4-business-alerts.baseline.json`. They use the
five cold samples per scene measured on 2026-12-14 at signed source
`f09793cca758df049e5076fff1ba8a46e1dd4c0c` (Chromium 154.0.8037.57, Node 24.24.0,
1440×900, the recorded synthetic fixture). Only action-added JS is compared:
maximum raw, gzip level 9, and Brotli-default bytes over the five samples;
nearest-rank P75 of browser readiness to the same visible landmark. Exceeding
a line is an alert; equality is within the line. These are not field metrics.

From `frontend/`, use the existing measurement command with
`scripts/phase4-surfaces.synthetic.json`, the intended loopback build and five
fresh contexts per scene. Then compare the saved JSON:

```sh
node scripts/report-phase4-business-alerts.mjs /tmp/phase4-surfaces.json
```

The JSON reporter returns `within_alert_lines`, `alerts`, or `not_comparable`.
Missing samples, mismatched browser/Node/viewport, or a different fixture are not
a pass. The one exact additive reader-projection fixture revision is also comparable:
the reporter reconstructs the historical SHA-256 by removing the added route
and validates that the route projects the already-recorded synthetic metadata
and version. Historical measurement and alert lines remain unchanged. New reports
carry the fixture SHA-256; the exact archived 35-sample report
is also accepted by its recorded SHA-256. This standalone command changes no
exit code for measurements or alerts and is not hooked into npm scripts or CI.

For verification without starting Chromium, compare `final-seven-scenes.json`
from the archived acceptance evidence. Expect seven scene entries, five samples
each and zero alerts. In one copy of that data, set the approved fixture hash
and replace public reading's action raw/gzip/Brotli bytes with
161793/55296/49151 and the five browser-ready times with 1101 ms. Expect alerts
for raw and ready time only (one above, one equal, and one below for the byte
dimensions), still exit code 0. The synthetic thresholds are diagnostics only.

This registration does not change `performance-budget.json`, its historical
records, the release checker, or any release decision. Approving a business
release budget and changing the scope of the historical shell limits require
separate authorization.
