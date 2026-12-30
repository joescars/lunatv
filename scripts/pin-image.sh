#!/usr/bin/env bash
# Pin docker-compose.yml to the published image built from one commit.
#
#   scripts/pin-image.sh <commit-sha> [compose-file]
#
# Resolves ghcr.io/joescars/lunatv:sha-<commit-sha> (tagged by the "Publish
# container image" workflow) to its immutable registry digest and rewrites the
# Compose `image:` line to <repo>:sha-<commit>@sha256:<digest>. Review the
# commit before pinning it. Needs `docker buildx` and registry access.
set -euo pipefail

REPO=ghcr.io/joescars/lunatv

usage() {
  echo "usage: $0 <40-character commit sha> [compose-file]" >&2
  exit 2
}

commit=${1:-}
compose=${2:-$(dirname "$0")/../docker-compose.yml}
[[ $commit =~ ^[0-9a-f]{40}$ ]] || usage
[[ -f $compose ]] || { echo "error: $compose not found" >&2; exit 1; }

ref="$REPO:sha-$commit"
digest=$(docker buildx imagetools inspect "$ref" --format '{{.Manifest.Digest}}')
digest=${digest//[[:space:]]/}
if [[ ! $digest =~ ^sha256:[0-9a-f]{64}$ ]]; then
  echo "error: could not resolve a digest for $ref (got: '$digest')" >&2
  exit 1
fi

pinned="$ref@$digest"
tmp=$(mktemp "${compose}.XXXXXX")
trap 'rm -f "$tmp"' EXIT
sed -E "s#^([[:space:]]*image:[[:space:]]*)${REPO//./\\.}(:[^[:space:]]*)?([[:space:]]*)\$#\\1${pinned}\\3#" "$compose" > "$tmp"
if ! grep -qF "image: $pinned" "$tmp"; then
  echo "error: no '$REPO' image line found in $compose" >&2
  exit 1
fi
cat "$tmp" > "$compose"
echo "Pinned $compose to $pinned"
