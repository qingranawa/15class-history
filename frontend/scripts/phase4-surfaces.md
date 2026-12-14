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
