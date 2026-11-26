import { useQueryClient } from "@tanstack/react-query";
import { Transaction } from "@mysten/sui/transactions";
import { BARTER_MODULE } from "@/config/constants";
import { useTransactionMutation } from "@/hooks/useTransactionMutation";
import { friendlyError } from "@/lib/errors";
import { toast } from "sonner";
import { useTxToast } from "@/components/TxToast";
import type { BidObject } from "@/types";

export function useRejectBid() {
  const { mutate, isPending } = useTransactionMutation();
  const queryClient = useQueryClient();
  const txToast = useTxToast();

  const rejectBid = (bid: BidObject, targetNftId: string) => {
    const tx = new Transaction();

    tx.moveCall({
      target: `${BARTER_MODULE}::reject_bid`,
      typeArguments: [bid.offeredType, bid.requestedType],
      arguments: [tx.object(bid.id), tx.object(targetNftId)],
    });

    mutate(tx, {
      onSuccess: ({ digest }) => {
        txToast.success("Bid rejected", {
          description: "Their NFTs and SUI went back to the bidder.",
          digest,
        });
        queryClient.invalidateQueries({ queryKey: ["ownedNFTs"] });
        queryClient.invalidateQueries({ queryKey: ["bidsForNFT"] });
        queryClient.invalidateQueries({ queryKey: ["receivedBids"] });
      },
      onError: (error) => {
        toast.error("Reject failed", { description: friendlyError(error) });
      },
    });
  };

  return { rejectBid, isPending };
}
