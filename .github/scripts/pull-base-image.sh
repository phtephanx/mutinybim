#!/usr/bin/env bash
# Downloads a Dockerfile's base images before CI builds it, so a busy registry doesn't fail the build:
#
#   bash .github/scripts/pull-base-image.sh <Dockerfile>
#
# public.ecr.aws allows one download a second without an account, and GitHub's runners share
# addresses. When it is busy, this gets the same image from Docker Hub, which has no such limit for
# GitHub's runners, then waits longer each time before trying both again. Docker checks the digest,
# so either registry gives the same image. Any other error, such as a wrong digest, stops it at once.
#
# It runs as its own step, so nothing here can retry the build. BASE_IMAGE_ARGS tells the build step
# to use a copy from Docker Hub.
set -euo pipefail

busy='429 Too Many Requests|toomanyrequests|rate exceeded|pull rate limit|registry: data limit exceeded[[:space:]]*$|: 5[0-9][0-9]\b|timeout|timed out|deadline exceeded|connection (reset|refused)|\bEOF\b|no such host|temporary failure in name resolution|network is unreachable|incorrect username or password'

pull() {
  local ecr=$1 hub=docker.io/library/${1#public.ecr.aws/docker/library/} wait from status answer
  for wait in 15 30 60 0; do
    for from in "$ecr" "$hub"; do
      echo "Downloading $from"
      status=0
      answer=$(timeout 60 docker pull --quiet "$from" 2>&1) || status=$?
      if [ "$status" = 0 ]; then
        [ "$from" = "$ecr" ] || args+=" --build-context $ecr=docker-image://$hub"
        return
      fi
      [ "$status" != 124 ] || answer="timeout: no complete download in 60 seconds"
      if ! grep -Eiq "$busy" <<<"$answer"; then
        echo "ERROR: $from: $answer"
        exit 1
      fi
      # Only the busy part: the CI report lists every line that says "error".
      echo "${from%%/*} is busy or unreachable ($(grep -Eio -m1 "$busy" <<<"$answer" | head -1))."
    done
    [ "$wait" = 0 ] || { echo "Trying both again in $wait seconds."; sleep "$wait"; }
  done
  echo "ERROR: Could not download the base image from public.ecr.aws or docker.io in 4 tries each. This is a download problem, not a problem with your change. A maintainer can rerun this job. Last answer: $answer"
  exit 1
}

args=
for image in $(sed -nE 's/^FROM (public\.ecr\.aws\/docker\/library\/[^ ]+@sha256:[0-9a-f]{64}).*/\1/p' "$1" | sort -u); do
  pull "$image"
done
echo "BASE_IMAGE_ARGS=$args" >> "$GITHUB_ENV"
