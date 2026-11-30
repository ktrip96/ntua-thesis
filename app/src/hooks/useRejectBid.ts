import { useQueryClient } from "@tanstack/react-query";
import { useCurrentAccount } from "@mysten/dapp-kit-react";
import { rejectBidTx } from "@/lib/bidTx";
import type { EnrichedBid } from "@/lib/bidEnriched";
import { useTransactionMutation } from "@/hooks/useTransactionMutation";
import { friendlyError } from "@/lib/errors";
import { toast } from "sonner";
import { useTxToast } from "@/components/TxToast";

export function useRejectBid() {
  const { mutate, isPending } = useTransactionMutation();
  const queryClient = useQueryClient();
  const txToast = useTxToast();
  const account = useCurrentAccount();

  const rejectBid = ({ bid, offeredNfts }: EnrichedBid, targetNftId: string) => {
    if (!account) return;
    mutate(rejectBidTx(bid, targetNftId, offeredNfts, account.address), {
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
