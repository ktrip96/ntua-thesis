export interface Nft {
  id: string;
  name: string;
  description: string;
  imageUrl: string;
  owner: string;
  // Normalized Move type. It is the NFT's collection: there is no collection field.
  type: string;
  rarity: string;
}

export interface BidObject {
  id: string;
  bidder: string;
  // Type parameter of the on-chain `Bid<Requested>`; the offered types live in its escrow.
  requestedType: string;
  offeredCount: number;
  offeredSui: string; // MIST as string for bigint safety
  targetNftId: string | null;
}
