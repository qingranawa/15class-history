#!/usr/bin/env bash
set -euo pipefail

case "${1:?inspection type required}" in
  dependencies)
    npm ci --prefix worker
    npm audit --audit-level=high
    npm audit --prefix worker --audit-level=high
    npm audit --prefix frontend --audit-level=high
    ;;
  data)
    npm run test:integration
    node --test tests/backup-recovery.test.mjs
    ;;
  maintenance)
    npm ci --prefix worker
    npm run check:dead-code
    npm run check:license
    node --test tests/performance-query.test.mjs
    ;;
  regression)
    npm run check:js
    npm run check:css
    npm run check:html
    npm run check:type
    npm run check:architecture
    npm run test:unit
    npm run build:pages:release
    npm run check:public-artifact
    npm run check:bundle-budget
    npm run typecheck --prefix frontend
    npm run test:unit --prefix frontend
    npm run build --prefix frontend
    npm run check:react-bundle-budget
    ;;
  browser|visual)
    npm run build --prefix frontend
    bash scripts/ci/circle-browser.sh "$1"
    ;;
  *) echo '未知巡检类型' >&2; exit 2 ;;
esac
