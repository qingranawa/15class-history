# React Pages build and release contract

Cloudflare Pages project `15class-history` builds the app through the root script
`npm run build:pages:react`. That script installs the isolated frontend lockfile
and runs its typecheck, Vite production build, artifact scanner, and complete
business bundle budget. It compacts the internal Vite dependency manifest before
the scanner and route graph verify the same JSON data. The only production asset
directory is `frontend/dist`.

The current component tree and route boundaries are documented in
[`react-frontend-architecture.md`](../project-knowledge/react-frontend-architecture.md).

The Pages project build output directory is `frontend/dist`; it must never point
to `history/` or the legacy release builder output. `npm run build:pages:release`
remains a separate rollback artifact check and is not the production build.
Production Git deployments stay disabled. After a reviewed local build, publish
the scanned `frontend/dist` together with the same revision's Pages Functions
using the established direct upload procedure in
[`react-production-cutover-runbook.md`](react-production-cutover-runbook.md).

The contract test in `tests/public-build.test.mjs` keeps the root build alias,
Vite output directory, and React entry document aligned. The
`npm run check:feature-parity` command verifies every UI capability has React behavior evidence,
the router mounts through React, and the React runtime has no iframe or HTML
string rendering path. Canvas graph drawing and anchor-based downloads remain
small browser APIs used by React feature components.
