#!/usr/bin/env bash
set -euo pipefail

install_pinned_font_package() {
  local package="$1"
  local upstream_version="$2"
  local installed_version
  local candidate_version
  local package_version
  local allowed_version
  local is_allowed=false

  installed_version="$(dpkg-query -W -f='${Version}' "$package" 2>/dev/null || true)"
  package_version="$installed_version"
  for allowed_version in "$upstream_version" "${upstream_version}build1"; do
    if [[ "$package_version" == "$allowed_version" ]]; then
      is_allowed=true
      break
    fi
  done

  if [[ "$is_allowed" != true ]]; then
    candidate_version="$(apt-cache policy "$package" | awk '/Candidate:/ { print $2 }')"
    is_allowed=false
    for allowed_version in "$upstream_version" "${upstream_version}build1"; do
      if [[ "$candidate_version" == "$allowed_version" ]]; then
        is_allowed=true
        break
      fi
    done
    if [[ "$is_allowed" != true ]]; then
      printf 'Expected %s from upstream version %s; installed=%s candidate=%s\n' \
        "$package" "$upstream_version" "${installed_version:-none}" "${candidate_version:-none}" >&2
      exit 1
    fi

    package_version="$candidate_version"
    if (( EUID == 0 )); then
      apt-get install --yes --allow-downgrades "$package=$package_version"
    else
      sudo apt-get install --yes --allow-downgrades "$package=$package_version"
    fi
  fi

  installed_version="$(dpkg-query -W -f='${Version}' "$package")"
  [[ "$installed_version" == "$package_version" ]]
  printf '%s=%s\n' "$package" "$package_version"
}

install_pinned_font_package fonts-noto-cjk '1:20240730+repack1-1'
install_pinned_font_package fonts-dejavu-core '2.37-8'

fc-cache --force

sans_fallback="$(fc-match --format='%{family[0]}' 'sans-serif:lang=zh-cn:charset=4e2d')"
serif_fallback="$(fc-match --format='%{family[0]}' 'serif:lang=zh-cn:charset=4e2d')"
monospace_fallback="$(fc-match --format='%{family[0]}' monospace)"
[[ "$sans_fallback" == "Noto Sans CJK SC" ]]
[[ "$serif_fallback" == "Noto Serif CJK SC" ]]
[[ "$monospace_fallback" == "DejaVu Sans Mono" ]]

printf 'Pinned browser fonts: %s / %s / %s\n' \
  "$sans_fallback" "$serif_fallback" "$monospace_fallback"
