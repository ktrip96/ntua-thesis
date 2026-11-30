import { useQueryClient } from "@tanstack/react-query";
import { cancelBidTx } from "@/lib/bidTx";
import type { EnrichedBid } from "@/lib/bidEnriched";
import { useTransactionMutation } from "@/hooks/useTransactionMutation";
import { friendlyError } from "@/lib/errors";
import { toast } from "sonner";
import { useTxToast } from "@/components/TxToast";

export function useCancelBid() {
  const { mutate, isPending } = useTransactionMutation();
  const queryClient = useQueryClient();
  const txToast = useTxToast();

  const cancelBid = ({ bid, offeredNfts, receiptId }: EnrichedBid, onSuccess?: () => void) => {
    mutate(cancelBidTx(bid, offeredNfts, receiptId), {
      onSuccess: ({ digest }) => {
        txToast.success("Bid cancelled", {
          description: "Your NFTs and SUI are back in your wallet.",
          digest,
        });
        queryClient.invalidateQueries({ queryKey: ["ownedNFTs"] });
        queryClient.invalidateQueries({ queryKey: ["marketplaceNFTs"] });
        queryClient.invalidateQueries({ queryKey: ["myBids"] });
        onSuccess?.();
      },
      onError: (error) => {
        toast.error("Cancel failed", { description: friendlyError(error) });
      },
    });
  };

  return { cancelBid, isPending };
}
