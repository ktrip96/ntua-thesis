import { useQuery } from "@tanstack/react-query";
import { useCurrentClient } from "@mysten/dapp-kit-react";
import type { ClientWithCoreApi, SuiClientTypes } from "@mysten/sui/client";
import { BID_NOTICE_TYPE } from "@/config/constants";
import { fetchObjects, fetchOfferedNfts, parseBidObject, type EnrichedBid } from "@/lib/bidEnriched";
import { listOwnedNfts } from "@/hooks/useOwnedNFTs";
import type { BidObject } from "@/types";

// A bid leaves a notice at the address of the NFT it targets, and the notice stays with the
// NFT across owners: the bids on an NFT are listed by its ID, without reading event history.
async function listNoticedBidIds(client: ClientWithCoreApi, nftId: string): Promise<string[]> {
  const bidIds: string[] = [];
  let cursor: string | null = null;
  do {
    const page: SuiClientTypes.ListOwnedObjectsResponse<{ json: true }> =
      await client.core.listOwnedObjects({
        owner: nftId,
        type: BID_NOTICE_TYPE,
        include: { json: true },
        cursor,
      });
    for (const obj of page.objects) {
      const bidId = obj.json?.bid_id;
      if (typeof bidId === "string") bidIds.push(bidId);
    }
    cursor = page.hasNextPage ? page.cursor : null;
  } while (cursor);
  return bidIds;
}

export function useReceivedBids(address: string | undefined) {
  const client = useCurrentClient();

  return useQuery({
    queryKey: ["receivedBids", address],
    queryFn: async (): Promise<EnrichedBid[]> => {
      if (!address) return [];

      const myNfts = await listOwnedNfts(client, address);
      if (myNfts.length === 0) return [];
      const nftById = new Map(myNfts.map((nft) => [nft.id, nft]));

      const noticed = await Promise.all(myNfts.map((nft) => listNoticedBidIds(client, nft.id)));
      const bidIds = [...new Set(noticed.flat())];
      if (bidIds.length === 0) return [];

      // A notice outlives its bid: a missing object means the bid was accepted, rejected or cancelled.
      const bids = (await fetchObjects(client, bidIds))
        .map(parseBidObject)
        .filter((b): b is BidObject => !!b);

      // A bid that requests another type than its target's can never be accepted, so it is noise.
      const myReceived = bids.filter((b) => {
        const nft = b.targetNftId ? nftById.get(b.targetNftId) : undefined;
        return !!nft && nft.type === b.requestedType && b.bidder !== address;
      });

      const offeredByBid = await Promise.all(myReceived.map((b) => fetchOfferedNfts(client, b)));

      return myReceived.map((bid, i) => ({
        bid,
        targetNft: nftById.get(bid.targetNftId!) ?? null,
        offeredNfts: offeredByBid[i],
      }));
    },
    enabled: !!address,
  });
}
