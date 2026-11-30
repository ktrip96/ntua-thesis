export const PACKAGE_ID = import.meta.env.VITE_PACKAGE_ID;

if (!PACKAGE_ID) {
  throw new Error(
    "VITE_PACKAGE_ID is not set. Run ./scripts/sync-env.sh or ./scripts/deploy.sh first.",
  );
}

// The demo collections are published on their own; the barter package does not know them.
export const COLLECTIONS_PACKAGE_ID = import.meta.env.VITE_COLLECTIONS_PACKAGE_ID;

if (!COLLECTIONS_PACKAGE_ID) {
  throw new Error(
    "VITE_COLLECTIONS_PACKAGE_ID is not set. Run ./scripts/sync-env.sh or ./scripts/deploy.sh first.",
  );
}

export const BARTER_MODULE = `${PACKAGE_ID}::barter`;

export const BID_TYPE = `${BARTER_MODULE}::Bid`;
export const BID_RECEIPT_TYPE = `${BARTER_MODULE}::BidReceipt`;
export const BID_NOTICE_TYPE = `${BARTER_MODULE}::BidNotice`;

export const EVENT_BID_PLACED = `${BARTER_MODULE}::BidPlaced`;
export const EVENT_BID_ACCEPTED = `${BARTER_MODULE}::BidAccepted`;
export const EVENT_BID_CANCELLED = `${BARTER_MODULE}::BidCancelled`;
export const EVENT_BID_REJECTED = `${BARTER_MODULE}::BidRejected`;
