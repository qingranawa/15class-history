#!/usr/bin/env bash
set -euo pipefail

runtime_packages=()
command -v python3 >/dev/null 2>&1 || runtime_packages+=(python3)
command -v curl >/dev/null 2>&1 || runtime_packages+=(curl)

if ((${#runtime_packages[@]})); then
  if (( EUID == 0 )); then
    apt-get install --quiet --yes "${runtime_packages[@]}"
  else
    sudo apt-get install --quiet --yes "${runtime_packages[@]}"
  fi
fi

bash scripts/ci/install-test-fonts.sh
