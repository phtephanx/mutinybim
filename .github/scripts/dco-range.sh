#!/usr/bin/env bash
# Resolve both ends first. An omitted revision in a Git range defaults to HEAD.
set -euo pipefail
base=$(git rev-parse --verify --end-of-options "${1:?Missing DCO base}^{commit}")
head=$(git rev-parse --verify --end-of-options "${2:?Missing DCO head}^{commit}")
git rev-list --no-merges "$base..$head" --
