#!/usr/bin/env bash
set -euo pipefail

font_package="fonts-noto-cjk"
font_upstream_version="1:20240730+repack1-1"
allowed_package_versions=(
  "$font_upstream_version"
  "${font_upstream_version}build1"
)

installed_version="$(dpkg-query -W -f='${Version}' "$font_package" 2>/dev/null || true)"
font_package_version="$installed_version"

if [[ ! " ${allowed_package_versions[*]} " =~ " ${font_package_version} " ]]; then
  candidate_version="$(apt-cache policy "$font_package" | awk '/Candidate:/ { print $2 }')"
  if [[ ! " ${allowed_package_versions[*]} " =~ " ${candidate_version} " ]]; then
    printf 'Expected %s from upstream version %s; installed=%s candidate=%s\n' \
      "$font_package" "$font_upstream_version" "${installed_version:-none}" "${candidate_version:-none}" >&2
    exit 1
  fi
  font_package_version="$candidate_version"
  sudo apt-get install --yes --allow-downgrades "$font_package=$font_package_version"
fi

installed_version="$(dpkg-query -W -f='${Version}' "$font_package")"
[[ "$installed_version" == "$font_package_version" ]]

fc-cache --force

sans_fallback="$(fc-match --format='%{family[0]}' 'sans-serif:lang=zh-cn:charset=4e2d')"
serif_fallback="$(fc-match --format='%{family[0]}' 'serif:lang=zh-cn:charset=4e2d')"
[[ "$sans_fallback" == "Noto Sans CJK SC" ]]
[[ "$serif_fallback" == "Noto Serif CJK SC" ]]

printf 'Pinned CJK fonts: %s / %s (%s, package %s)\n' \
  "$sans_fallback" "$serif_fallback" "$font_upstream_version" "$font_package_version"
