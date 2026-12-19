#!/usr/bin/env bash
set -euo pipefail

mkdir -p /tmp/history-deps
curl --fail --silent --show-error --location https://cdn.jsdelivr.net/npm/chart.js@4.4.7/dist/chart.umd.min.js -o /tmp/history-deps/chart.js
curl --fail --silent --show-error --location https://cdn.jsdelivr.net/npm/vis-network@9.1.9/standalone/umd/vis-network.min.js -o /tmp/history-deps/vis.js
curl --fail --silent --show-error --location https://cdn.jsdelivr.net/npm/html2canvas@1.4.1/dist/html2canvas.js -o /tmp/history-deps/html2canvas.js
bash scripts/ci/install-test-browser-runtime.sh
export HISTORY_TEST_URL=http://127.0.0.1:8765
export HISTORY_SCREENSHOT_DIR="$PWD/visual-regression-artifacts"
python3 -m http.server 8765 --directory history --bind 127.0.0.1 >/tmp/history-pages.log 2>&1 &
server_pid=$!
trap 'kill "$server_pid" 2>/dev/null || true' EXIT
for ((attempt=1; attempt<=20; attempt++)); do
  if curl --fail --silent "$HISTORY_TEST_URL/index.html" >/dev/null; then break; fi
  sleep 1
done
curl --fail --silent "$HISTORY_TEST_URL/index.html" >/dev/null
case "${1:?browser suite required}" in
  components)
    npm run test:components
    ;;
  frontend)
    LAYOUT_PROBE_TEST=1 node tests/layout-integrity.cjs
    npm run test:layout
    node tests/interaction-regression.cjs
    node tests/login-regression.cjs
    node tests/failure-regression.cjs
    UI_MATRIX_WIDTH=390 UI_MATRIX_SCHEME=light node tests/ui-matrix.cjs
    UI_MATRIX_WIDTH=390 UI_MATRIX_SCHEME=dark node tests/ui-matrix.cjs
    VISUAL_WIDTHS=320,390,768,1440 VISUAL_THEMES=light,dark VISUAL_DIFF_MAX_PERCENT=2 npm run test:visual
    log="$(mktemp)"
    if VISUAL_PAGES=home VISUAL_WIDTHS=320 VISUAL_THEMES=light VISUAL_INJECT_DEFECT=1 npm run test:visual >"$log" 2>&1; then
      cat "$log"; echo '注入缺陷后视觉检查意外通过' >&2; exit 1
    fi
    grep -F 'Visual regression budget exceeded' "$log" || { cat "$log"; exit 1; }
    ;;
  full)
    npm run check:feature-parity
    HISTORY_TEST_ENGINES=chromium npm run test:browser
    VISUAL_PAGES=all VISUAL_WIDTHS=320,360,390,430,768,1024,1440,1920 VISUAL_THEMES=light,dark VISUAL_DIFF_MAX_PERCENT=2 npm run test:visual
    ;;
  *) echo '未知浏览器检查' >&2; exit 2 ;;
esac
