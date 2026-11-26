import { useQueryClient } from "@tanstack/react-query";
import { Transaction } from "@mysten/sui/transactions";
import { BARTER_MODULE } from "@/config/constants";
import { useTransactionMutation } from "@/hooks/useTransactionMutation";
import { friendlyError } from "@/lib/errors";
import { toast } from "sonner";
import { useTxToast } from "@/components/TxToast";
import type { Nft } from "@/types";

export function usePlaceBid() {
  const { mutate, isPending } = useTransactionMutation();
  const queryClient = useQueryClient();
  const txToast = useTxToast();

  const placeBid = (
    offered: Nft[],
    offeredSuiMist: bigint,
    target: Nft,
    onSuccess?: () => void,
  ) => {
    const tx = new Transaction();

    // A SUI-only bid must still name an Offered type; the target's is as good as any.
    const offeredType = offered[0]?.type ?? target.type;
    const nftArgs = offered.map((nft) => tx.object(nft.id));
    const offeredVec = tx.makeMoveVec({ type: offeredType, elements: nftArgs });

    // The contract always takes a Coin<SUI>; a zero split is fine.
    const [suiCoin] = tx.splitCoins(tx.gas, [offeredSuiMist]);

    tx.moveCall({
      target: `${BARTER_MODULE}::place_bid`,
      typeArguments: [offeredType, target.type],
      arguments: [offeredVec, suiCoin, tx.pure.u64(1), tx.pure.option("id", target.id)],
    });

    mutate(tx, {
      onSuccess: ({ digest }) => {
        txToast.success("Bid placed", {
          description: "The owner can accept or reject it. Cancel any time to get everything back.",
          digest,
        });
        queryClient.invalidateQueries({ queryKey: ["ownedNFTs"] });
        queryClient.invalidateQueries({ queryKey: ["marketplaceNFTs"] });
        queryClient.invalidateQueries({ queryKey: ["bidsForNFT"] });
        queryClient.invalidateQueries({ queryKey: ["myBids"] });
        onSuccess?.();
      },
      onError: (error) => {
        toast.error("Bid failed", { description: friendlyError(error) });
      },
    });
  };

  return { placeBid, isPending };
}
