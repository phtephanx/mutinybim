#!/usr/bin/env bash
# Synthetic snapshots from before and after listing the commits of one PR.
set -euo pipefail
before='{"total":2,"head":"b"}'
one='{"sha":"a","parents":[{}],"commit":{"author":{"email":"x@example.org"},"message":"Example"}}'
merge='{"sha":"b","parents":[{},{}]}'
both="[$one,$merge]"

filter() {
  jq -ce --argjson before "$before" --argjson after "$2" -f .github/scripts/dco-queue.jq <<< "$1"
}
refuse() {
  if filter "$2" "$3" >/dev/null 2>&1; then
    echo "Expected the sign-off check to refuse $1." >&2
    exit 1
  fi
}

# An unsigned merge is included for completeness, then excluded from DCO.
test "$(filter "$both" "$before")" = "[$one]"
refuse "an empty list" '[]' "$before"
refuse "a short page that includes the head" "[$merge]" "$before"
refuse "a repeated page" "[$merge,$merge]" "$before"
refuse "missing author details" "[{\"sha\":\"a\",\"parents\":[]},$merge]" "$before"
refuse "a missing head" "[$one,{\"sha\":\"c\",\"parents\":[]}]" "$before"
refuse "a changed head with the same count" "$both" '{"total":2,"head":"c"}'
refuse "a changed count" "$both" '{"total":3,"head":"b"}'

# A successful walk may have no non-merge commits, but a failed walk must
# never look like a successful empty range.
range=.github/scripts/dco-range.sh
empty=$(bash "$range" HEAD HEAD)
test -z "$empty"
for pair in 'missing-dco-base HEAD' 'HEAD missing-dco-head'; do
  read -r base head <<< "$pair"
  if bash "$range" "$base" "$head" >/dev/null 2>&1; then
    echo "Expected the sign-off check to refuse $base..$head." >&2
    exit 1
  fi
done
# A history walk can fail after writing part of its output.
if (
  git() {
    if [ "$1" = rev-list ]; then
      command git rev-parse HEAD
      return 1
    fi
    command git "$@"
  }
  export -f git
  bash "$range" HEAD HEAD
) >/dev/null; then
  echo "Expected the sign-off check to reject a partial history walk." >&2
  exit 1
fi
