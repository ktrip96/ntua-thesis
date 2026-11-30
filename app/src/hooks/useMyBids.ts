import { useQuery } from "@tanstack/react-query";
import { useCurrentClient } from "@mysten/dapp-kit-react";
import type { ClientWithCoreApi, SuiClientTypes } from "@mysten/sui/client";
import { BID_RECEIPT_TYPE } from "@/config/constants";
import {
  fetchNfts,
  fetchObjects,
  fetchOfferedNfts,
  parseBidObject,
  type EnrichedBid,
} from "@/lib/bidEnriched";
import type { BidObject } from "@/types";

interface Receipt {
  receiptId: string;
  bidId: string;
}

// The wallet holds one receipt per placed bid, so a bid is found however old it is.
async function listReceipts(client: ClientWithCoreApi, owner: string): Promise<Receipt[]> {
  const receipts: Receipt[] = [];
  let cursor: string | null = null;
  do {
    const page: SuiClientTypes.ListOwnedObjectsResponse<{ json: true }> =
      await client.core.listOwnedObjects({
        owner,
        type: BID_RECEIPT_TYPE,
        include: { json: true },
        cursor,
      });
    for (const obj of page.objects) {
      const bidId = obj.json?.bid_id;
      if (typeof bidId === "string") receipts.push({ receiptId: obj.objectId, bidId });
    }
    cursor = page.hasNextPage ? page.cursor : null;
  } while (cursor);
  return receipts;
}

export function useMyBids(address: string | undefined) {
  const client = useCurrentClient();

  return useQuery({
    queryKey: ["myBids", address],
    queryFn: async (): Promise<EnrichedBid[]> => {
      if (!address) return [];

      const receipts = await listReceipts(client, address);
      if (receipts.length === 0) return [];

      const bidObjects = await fetchObjects(
        client,
        receipts.map((r) => r.bidId),
      );

      // A receipt whose bid someone else closed stays in the wallet; it is skipped, never deleted.
      const live: { receiptId: string; bid: BidObject }[] = [];
      receipts.forEach(({ receiptId }, i) => {
        const bid = parseBidObject(bidObjects[i]);
        if (bid) live.push({ receiptId, bid });
      });

      const targetIds = [
        ...new Set(live.map(({ bid }) => bid.targetNftId).filter((id): id is string => !!id)),
      ];
      const targetLookup = await fetchNfts(client, targetIds);
      const offeredByBid = await Promise.all(live.map(({ bid }) => fetchOfferedNfts(client, bid)));

      return live.map(({ receiptId, bid }, i) => ({
        bid,
        targetNft: bid.targetNftId ? targetLookup.get(bid.targetNftId) ?? null : null,
        offeredNfts: offeredByBid[i],
        receiptId,
      }));
    },
    enabled: !!address,
  });
}
