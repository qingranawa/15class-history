#!/usr/bin/env bash
set -euo pipefail

# 与页面使用同版本的浏览器发行文件。先校验 npm 包完整性，再提取指定文件。
mkdir -p /tmp/history-deps
fetch_browser_fixture() {
  local package="$1" version="$2" member="$3" output="$4" digest="$5"
  local archive="/tmp/history-deps/$package.tgz"
  curl --fail --silent --show-error --location --retry 3 \
    "https://registry.npmjs.org/$package/-/$package-$version.tgz" -o "$archive"
  if [[ "$(openssl dgst -sha512 -binary "$archive" | openssl base64 -A)" != "$digest" ]]; then
    echo "$package@$version 完整性校验失败" >&2
    return 1
  fi
  tar -xOzf "$archive" "package/$member" >"/tmp/history-deps/$output"
}
fetch_browser_fixture chart.js 4.4.7 dist/chart.umd.js chart.js \
  'pwkcKfdzTMAU/+jNosKhNL2bHtJc/sSmYgVbuGTEDhzkrhmyihmP7vUc/5ZK9WopidMDHNe3Wm7jOd/WhuHWuw=='
fetch_browser_fixture html2canvas 1.4.1 dist/html2canvas.js html2canvas.js \
  'fPU6BHNpsyIhr8yyMpTLLxAbkaK8ArIBcmZIRiBLiDhjeqvXolaEmDGmELFuX9I4xDcaKKcJl+TKZLqruBbmWA=='
fetch_browser_fixture vis-network 9.1.9 standalone/umd/vis-network.min.js vis.js \
  'Ft+hLBVyiLstVYSb69Q1OIQeh3FeUxHJn0WdFcq+BFPqs+Vq1ibMi2sb//cxgq1CP7PH4yOXnHxEH/B2VzpZYA=='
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
    COMPONENT_TEST_ARTIFACTS=/tmp/history-legacy/components npm run test:components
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
