#!/usr/bin/env bash
# Prints the package ID of a copy of the demo collections that the automated checks mint into.
#
# Minting is open and the app lists every NFT of its collections, so a check that minted into
# the deployed collections would fill the marketplace with test NFTs for good. The checks use
# their own publication of the same source instead; the protocol trades it like any package.
#
# The copy is published once and its ID kept in .test-collections. `--fresh` publishes a new
# one and does not keep it: the browser checks need a marketplace that holds only their NFTs.

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
PROJECT_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
CACHE="$PROJECT_ROOT/.test-collections"

if [ "${1:-}" != "--fresh" ] && [ -s "$CACHE" ]; then
  cat "$CACHE"
  exit 0
fi

# Published from a copy without Published.toml, so the deployed publication stays on record.
WORK_DIR="$(mktemp -d)"
trap 'rm -rf "$WORK_DIR"' EXIT
cp -R "$PROJECT_ROOT/collections/sources" "$PROJECT_ROOT/collections/Move.toml" \
  "$PROJECT_ROOT/collections/Move.lock" "$WORK_DIR/"

COLLECTIONS_ID="$(bash "$SCRIPT_DIR/publish-collections.sh" "$WORK_DIR")"
if [ "${1:-}" != "--fresh" ]; then
  echo "$COLLECTIONS_ID" > "$CACHE"
fi
echo "$COLLECTIONS_ID"
