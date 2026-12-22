#!/usr/bin/env bash
set -euo pipefail

# The job keys are retained for existing status contexts; all browser tests
# execute the React runtime. No static legacy server or external test assets.
export HISTORY_SCREENSHOT_DIR="${HISTORY_SCREENSHOT_DIR:-$PWD/visual-regression-artifacts}"
suite="${1:?browser suite required}"
npm --prefix frontend run check:artifact
bash scripts/ci/install-test-browser-runtime.sh
case "$suite" in
  components)
    npm run test:components
    ;;
  frontend)
    LAYOUT_PROBE_TEST=1 npm run test:layout
    npm run test:layout
    npm run test:browser -- tests/archive-home.spec.ts tests/formal-account.spec.ts tests/session-recovery.spec.ts tests/responsive-matrix.spec.ts
    VISUAL_WIDTHS=320,390,768,1440 VISUAL_THEMES=light,dark npm run test:visual
    log="$(mktemp)"
    trap 'rm -f "$log"' EXIT
    if VISUAL_PAGES=home VISUAL_WIDTHS=320 VISUAL_THEMES=light VISUAL_INJECT_DEFECT=1 npm run test:visual >"$log" 2>&1; then
      cat "$log"; echo '注入缺陷后视觉检查意外通过' >&2; exit 1
    fi
    grep -F 'Visual regression budget exceeded' "$log" || { cat "$log"; exit 1; }
    ;;
  full|browser)
    npm run check:feature-parity
    for engine in chromium firefox webkit; do
      REACT_TEST_ENGINES="$engine" npm run test:browser
    done
    if [ "$suite" = full ]; then npm run test:visual; fi
    ;;
  visual)
    npm run test:visual
    ;;
  *) echo '未知 React 浏览器检查' >&2; exit 2 ;;
esac
