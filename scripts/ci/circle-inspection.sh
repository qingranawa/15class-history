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
    mkdir -p /tmp/history-deps
    curl --fail --silent --show-error --location https://cdn.jsdelivr.net/npm/chart.js@4.4.7/dist/chart.umd.min.js -o /tmp/history-deps/chart.js
    curl --fail --silent --show-error --location https://cdn.jsdelivr.net/npm/vis-network@9.1.9/standalone/umd/vis-network.min.js -o /tmp/history-deps/vis.js
    curl --fail --silent --show-error --location https://cdn.jsdelivr.net/npm/html2canvas@1.4.1/dist/html2canvas.min.js -o /tmp/history-deps/html2canvas.js
    export HISTORY_TEST_URL=http://127.0.0.1:8765
    python3 -m http.server 8765 --directory history --bind 127.0.0.1 >/tmp/history-pages.log 2>&1 &
    server_pid=$!
    trap 'kill "$server_pid" 2>/dev/null || true' EXIT
    for ((attempt=1; attempt<=20; attempt++)); do
      if curl --fail --silent "$HISTORY_TEST_URL/index.html" >/dev/null; then break; fi
      sleep 1
    done
    curl --fail --silent "$HISTORY_TEST_URL/index.html" >/dev/null
    if [ "$1" = browser ]; then
      HISTORY_TEST_ENGINES=chromium npm run test:browser
    else
      export HISTORY_SCREENSHOT_DIR="$PWD/visual-regression-artifacts"
      export VISUAL_PAGES=all VISUAL_DIFF_MAX_PERCENT=2
      npm run test:visual
    fi
    ;;
  *) echo '未知巡检类型' >&2; exit 2 ;;
esac
