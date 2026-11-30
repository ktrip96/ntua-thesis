#!/usr/bin/env bash
# Publishes the demo collections found in <package-dir> on testnet, creates the Display of
# each collection and destroys the UpgradeCap. Prints the new package ID on stdout; progress
# goes to stderr. Used by deploy.sh for collections/ and by test-collections.sh for a copy.
# Usage: publish-collections.sh <package-dir>

set -euo pipefail

PACKAGE_DIR="${1:?usage: publish-collections.sh <package-dir>}"
SUI=(sui client --client.env testnet)

cd "$PACKAGE_DIR"
# No --gas-budget: the CLI dry-runs each transaction and sets the budget itself.
read -r COLLECTIONS_ID UPGRADE_CAP PUBLISHER <<<"$("${SUI[@]}" publish --json | node -e '
  const changes = JSON.parse(require("fs").readFileSync(0, "utf8")).objectChanges;
  const created = (type) =>
    changes.find((c) => c.type === "created" && c.objectType === type)?.objectId ?? "";
  console.log(
    changes.find((c) => c.type === "published")?.packageId ?? "",
    created("0x2::package::UpgradeCap"),
    created("0x2::package::Publisher"),
  );
')"
if [ -z "$COLLECTIONS_ID" ] || [ -z "$UPGRADE_CAP" ] || [ -z "$PUBLISHER" ]; then
  echo "ERROR: could not read the package, UpgradeCap and Publisher IDs from the publish output" >&2
  exit 1
fi
echo "Published collections package $COLLECTIONS_ID" >&2

# A Display lives in the shared registry at 0xd, which `init` cannot receive, so each
# collection's Display is created here with one of the package's Publishers, then shared.
DEPLOYER="$(sui client active-address)"
"${SUI[@]}" ptb \
  --move-call "$COLLECTIONS_ID::car::new_display" @0xd "@$PUBLISHER" --assign car \
  --move-call "0x2::display_registry::share" "<$COLLECTIONS_ID::car::Car>" car.0 \
  --move-call "$COLLECTIONS_ID::house::new_display" @0xd "@$PUBLISHER" --assign house \
  --move-call "0x2::display_registry::share" "<$COLLECTIONS_ID::house::House>" house.0 \
  --move-call "$COLLECTIONS_ID::ticket::new_display" @0xd "@$PUBLISHER" --assign ticket \
  --move-call "0x2::display_registry::share" "<$COLLECTIONS_ID::ticket::Ticket>" ticket.0 \
  --transfer-objects "[car.1, house.1, ticket.1]" "@$DEPLOYER" > /dev/null
echo "Shared Display<Car>, Display<House> and Display<Ticket>" >&2

"${SUI[@]}" call --package 0x2 --module package --function make_immutable \
  --args "$UPGRADE_CAP" > /dev/null
echo "Destroyed UpgradeCap $UPGRADE_CAP" >&2

echo "$COLLECTIONS_ID"
