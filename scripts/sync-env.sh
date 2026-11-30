#!/usr/bin/env bash
# Reads the testnet publication of both packages and writes their IDs to app/.env

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
PROJECT_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"

ENV_FILE="$PROJECT_ROOT/app/.env"

# Prints the published-at address of the [published.testnet] table of a Published.toml.
published_at() {
  local toml_file="$1"
  if [ ! -f "$toml_file" ]; then
    echo "ERROR: $toml_file not found. Deploy first: ./scripts/deploy.sh" >&2
    exit 1
  fi
  local package_id
  package_id=$(awk '
    $0 == "[published.testnet]" { in_block = 1; next }
    /^\[/ { in_block = 0 }
    in_block && /^published-at/ {
      match($0, /"[^"]+"/)
      print substr($0, RSTART + 1, RLENGTH - 2)
      exit
    }
  ' "$toml_file")
  if [ -z "$package_id" ]; then
    echo "ERROR: no published-at for [published.testnet] in $toml_file" >&2
    exit 1
  fi
  echo "$package_id"
}

BARTER_ID="$(published_at "$PROJECT_ROOT/Published.toml")"
COLLECTIONS_ID="$(published_at "$PROJECT_ROOT/collections/Published.toml")"

printf 'VITE_PACKAGE_ID=%s\nVITE_COLLECTIONS_PACKAGE_ID=%s\n' "$BARTER_ID" "$COLLECTIONS_ID" > "$ENV_FILE"
echo "Synced app/.env: barter $BARTER_ID, collections $COLLECTIONS_ID"
