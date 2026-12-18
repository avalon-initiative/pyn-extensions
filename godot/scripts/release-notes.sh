#!/bin/sh
# Prints the CHANGELOG.md section of one version (without its heading); fails when it is missing or empty.
set -eu
version=$1
notes=$(awk -v h="## $version" '$0 == h { on = 1; next } /^## / { on = 0 } on' "$(dirname "$0")/../CHANGELOG.md" | sed '/./,$!d')
if [ -z "$notes" ]; then
  echo "::error::CHANGELOG.md has no notes for $version" >&2
  exit 1
fi
printf '%s\n' "$notes"
