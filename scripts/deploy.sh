#!/usr/bin/env bash
# Deploys the two Move packages to testnet (the barter protocol, then the demo collections),
# makes both immutable and syncs their package IDs to app/.env.
#
# Every run is a new deployment: new package IDs, recorded in the two Published.toml files.
# It uses the `testnet` environment and the active address of the sui CLI, which pays the gas.

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
PROJECT_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
SUI=(sui client --client.env testnet)

if ! "${SUI[@]}" gas 2>/dev/null | grep -q "0x"; then
  echo "ERROR: $(sui client active-address) holds no SUI on testnet."
  echo "Get some at https://faucet.sui.io and run this script again."
  exit 1
fi

# The CLI refuses to publish a package whose Published.toml already records a testnet
# publication, so the previous record is dropped first.
forget_publication() {
  local published_toml="$1/Published.toml"
  [ -f "$published_toml" ] || return 0
  awk '
    /^\[published\.testnet\]/ { skip = 1; next }
    /^\[/                     { skip = 0 }
    !skip                     { print }
  ' "$published_toml" > "$published_toml.tmp" && mv "$published_toml.tmp" "$published_toml"
}

echo "==> Publishing the barter protocol..."
cd "$PROJECT_ROOT"
forget_publication "$PROJECT_ROOT"
# No --gas-budget: the CLI dry-runs each transaction and sets the budget itself.
read -r BARTER_ID BARTER_CAP <<<"$("${SUI[@]}" publish --json | node -e '
  const changes = JSON.parse(require("fs").readFileSync(0, "utf8")).objectChanges;
  console.log(
    changes.find((c) => c.type === "published")?.packageId ?? "",
    changes.find((c) => c.type === "created" && c.objectType === "0x2::package::UpgradeCap")?.objectId ?? "",
  );
')"
if [ -z "$BARTER_ID" ] || [ -z "$BARTER_CAP" ]; then
  echo "ERROR: could not read the package and UpgradeCap IDs from the publish output"
  exit 1
fi
echo "Published barter package $BARTER_ID"

# Whoever holds an UpgradeCap could publish a new version of the code; for the protocol that
# means a version that empties live bids. The cap is destroyed: the package stays as published.
"${SUI[@]}" call --package 0x2 --module package --function make_immutable \
  --args "$BARTER_CAP" > /dev/null
echo "Destroyed UpgradeCap $BARTER_CAP"

# The collections are a package of their own: the protocol is published without them and
# trades their NFTs like those of any other package.
echo ""
echo "==> Publishing the demo collections..."
forget_publication "$PROJECT_ROOT/collections"
bash "$SCRIPT_DIR/publish-collections.sh" "$PROJECT_ROOT/collections" > /dev/null

echo ""
echo "==> Syncing env..."
bash "$SCRIPT_DIR/sync-env.sh"

echo ""
echo "Deploy complete! Run 'cd app && npm run dev' to start the frontend."
