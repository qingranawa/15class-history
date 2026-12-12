#!/usr/bin/env bash
set -euo pipefail

font_package_version="1:20240730+repack1-1"
installed_version="$(dpkg-query -W -f='${Version}' fonts-noto-cjk 2>/dev/null || true)"

if [[ "$installed_version" != "$font_package_version" ]]; then
  sudo apt-get install --yes --allow-downgrades "fonts-noto-cjk=$font_package_version"
fi

fc-cache --force

sans_fallback="$(fc-match --format='%{family[0]}' 'sans-serif:lang=zh-cn:charset=4e2d')"
serif_fallback="$(fc-match --format='%{family[0]}' 'serif:lang=zh-cn:charset=4e2d')"
[[ "$sans_fallback" == "Noto Sans CJK SC" ]]
[[ "$serif_fallback" == "Noto Serif CJK SC" ]]

printf 'Pinned CJK fonts: %s / %s (%s)\n' \
  "$sans_fallback" "$serif_fallback" "$font_package_version"
