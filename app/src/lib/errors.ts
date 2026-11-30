export function friendlyError(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error ?? "");
  if (/reject|denied|cancel/i.test(message) && /user|wallet|sign/i.test(message)) {
    return "The transaction was rejected in your wallet. Try again.";
  }
  // A Move abort names its error constant, as in `'ENotBidder': Only the bidder ...`.
  const abort = message.match(/MoveAbort.*?'(E[A-Za-z]+)'/);
  if (abort) {
    const reasons: Record<string, string> = {
      ENotBidder: "Only the bidder can do that.",
      ENotTargetNft: "The bid asks for a specific NFT, and this is not it.",
      EEmptyBid: "A bid must offer at least one NFT or some SUI.",
      EBidNotTargeted: "This bid has no target NFT, so it can't be rejected.",
      ENotTargetNftOwner: "Only the owner of the requested NFT can reject this bid.",
      EEscrowNotEmpty: "The bid holds NFTs this page did not load. Refresh and try again.",
      ETooManyOfferedNfts: "That is more NFTs than one bid can hold.",
      ENoNftsToEscrow: "The offer listed a collection without any NFT.",
    };
    return reasons[abort[1]] ?? "The contract rejected the transaction.";
  }
  // Checked after the contract's own errors: their text can mention gas or balances too.
  if (/InsufficientGas|insufficient (gas|balance|coin)|not enough (gas|sui|balance)|GasBalanceTooLow/i.test(message)) {
    return "Not enough SUI to pay for gas. Top up your wallet and try again.";
  }
  return message.length > 160 ? `${message.slice(0, 157)}…` : message || "Something went wrong.";
}
