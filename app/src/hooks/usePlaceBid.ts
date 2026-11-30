import { useQueryClient } from "@tanstack/react-query";
import { placeBidTx } from "@/lib/bidTx";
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
    mutate(placeBidTx(offered, offeredSuiMist, target), {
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
