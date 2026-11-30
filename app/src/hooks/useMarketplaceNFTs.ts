import { useQuery } from "@tanstack/react-query";
import { useCurrentClient } from "@mysten/dapp-kit-react";
import { COLLECTIONS } from "@/config/catalog";
import { fetchObjects, nftFromObject } from "@/lib/bidEnriched";
import { listObjectIdsOfType } from "@/lib/liveObjects";
import type { Nft } from "@/types";

export function useMarketplaceNFTs() {
  const client = useCurrentClient();

  return useQuery({
    queryKey: ["marketplaceNFTs"],
    queryFn: async (): Promise<Nft[]> => {
      const perCollection = await Promise.all(COLLECTIONS.map((c) => listObjectIdsOfType(c.type)));
      // The index says which NFTs exist; their owner and fields are read from the full node.
      const objects = await fetchObjects(client, perCollection.flat());

      const nfts: Nft[] = [];
      for (const obj of objects) {
        const nft = nftFromObject(obj);
        // Object-owned NFTs are escrowed in a bid; only wallet-held ones are on the table.
        if (!nft || !nft.owner) continue;
        nfts.push(nft);
      }

      return nfts;
    },
  });
}
