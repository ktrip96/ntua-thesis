import { useQuery } from "@tanstack/react-query";
import { useCurrentClient } from "@mysten/dapp-kit-react";
import { COLLECTIONS } from "@/config/catalog";
import { OBJECT_INCLUDE, nftFromObject } from "@/lib/bidEnriched";
import type { ClientWithCoreApi, SuiClientTypes } from "@mysten/sui/client";
import type { Nft } from "@/types";

async function listOwnedOfType(
  client: ClientWithCoreApi,
  owner: string,
  type: string,
): Promise<Nft[]> {
  const nfts: Nft[] = [];
  let cursor: string | null = null;

  do {
    const page: SuiClientTypes.ListOwnedObjectsResponse<
      typeof OBJECT_INCLUDE
    > = await client.core.listOwnedObjects({
      owner,
      type,
      include: OBJECT_INCLUDE,
      cursor,
    });

    for (const obj of page.objects) {
      const nft = nftFromObject(obj);
      if (nft) nfts.push({ ...nft, owner });
    }

    cursor = page.hasNextPage ? page.cursor : null;
  } while (cursor);

  return nfts;
}

// The node filters owned objects by one type, so each collection is its own query.
export async function listOwnedNfts(client: ClientWithCoreApi, owner: string): Promise<Nft[]> {
  const perCollection = await Promise.all(
    COLLECTIONS.map((c) => listOwnedOfType(client, owner, c.type)),
  );
  return perCollection.flat();
}

export function useOwnedNFTs(address: string | undefined) {
  const client = useCurrentClient();

  return useQuery({
    queryKey: ["ownedNFTs", address],
    queryFn: (): Promise<Nft[]> => (address ? listOwnedNfts(client, address) : Promise.resolve([])),
    enabled: !!address,
  });
}
