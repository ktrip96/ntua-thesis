import { useQueryClient } from "@tanstack/react-query";
import { acceptBidTx } from "@/lib/bidTx";
import type { EnrichedBid } from "@/lib/bidEnriched";
import { useTransactionMutation } from "@/hooks/useTransactionMutation";
import { friendlyError } from "@/lib/errors";
import { toast } from "sonner";
import { useTxToast } from "@/components/TxToast";

interface AcceptOptions {
  description?: string;
  onSuccess?: () => void;
}

export function useAcceptBid() {
  const { mutate, isPending } = useTransactionMutation();
  const queryClient = useQueryClient();
  const txToast = useTxToast();

  const acceptBid = (
    { bid, offeredNfts }: EnrichedBid,
    nftId: string,
    options: AcceptOptions = {},
  ) => {
    mutate(acceptBidTx(bid, nftId, offeredNfts), {
      onSuccess: ({ digest }) => {
        txToast.success("Trade complete", {
          description: options.description ?? "The NFTs have been swapped.",
          digest,
        });
        queryClient.invalidateQueries({ queryKey: ["ownedNFTs"] });
        queryClient.invalidateQueries({ queryKey: ["marketplaceNFTs"] });
        queryClient.invalidateQueries({ queryKey: ["bidsForNFT"] });
        queryClient.invalidateQueries({ queryKey: ["myBids"] });
        queryClient.invalidateQueries({ queryKey: ["receivedBids"] });
        options.onSuccess?.();
      },
      onError: (error) => {
        toast.error("Accept failed", { description: friendlyError(error) });
      },
    });
  };

  return { acceptBid, isPending };
}
