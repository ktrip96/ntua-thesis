import { Transaction, type TransactionObjectArgument } from "@mysten/sui/transactions";
import { BARTER_MODULE } from "@/config/constants";
import type { BidObject, Nft } from "@/types";

type Escrowed = Pick<Nft, "id" | "type">;

// `escrow` and `deliver` take one Move type per call, so NFTs are grouped by collection.
function idsByType(nfts: Escrowed[]): [string, string[]][] {
  const groups = new Map<string, string[]>();
  for (const { id, type } of nfts) groups.set(type, [...(groups.get(type) ?? []), id]);
  return [...groups];
}

export function placeBidTx(offered: Nft[], offeredSuiMist: bigint, target: Nft): Transaction {
  const tx = new Transaction();

  // The contract always takes a Coin<SUI>; a zero split is fine.
  const [suiCoin] = tx.splitCoins(tx.gas, [offeredSuiMist]);
  const draft = tx.moveCall({
    target: `${BARTER_MODULE}::new`,
    typeArguments: [target.type],
    arguments: [suiCoin, tx.pure.option("id", target.id)],
  });

  for (const [type, ids] of idsByType(offered)) {
    tx.moveCall({
      target: `${BARTER_MODULE}::escrow`,
      typeArguments: [type, target.type],
      arguments: [draft, tx.makeMoveVec({ type, elements: ids.map((id) => tx.object(id)) })],
    });
  }

  // A draft cannot be dropped: the transaction fails unless it ends by placing the bid.
  tx.moveCall({ target: `${BARTER_MODULE}::place`, typeArguments: [target.type], arguments: [draft] });

  return tx;
}

// Closing returns a `Release` that only `finish` consumes, after every NFT was delivered.
function settle(tx: Transaction, release: TransactionObjectArgument, escrow: Escrowed[]) {
  for (const [type, ids] of idsByType(escrow)) {
    tx.moveCall({
      target: `${BARTER_MODULE}::deliver`,
      typeArguments: [type],
      arguments: [release, tx.pure.vector("id", ids)],
    });
  }
  tx.moveCall({ target: `${BARTER_MODULE}::finish`, arguments: [release] });
}

export function acceptBidTx(bid: BidObject, nftId: string, escrow: Escrowed[]): Transaction {
  const tx = new Transaction();

  const release = tx.moveCall({
    target: `${BARTER_MODULE}::accept`,
    typeArguments: [bid.requestedType],
    arguments: [tx.object(bid.id), tx.object(nftId)],
  });
  settle(tx, release, escrow);

  return tx;
}

// The receipt goes with the bid it points to; no other receipt is ever deleted, because a
// receipt is the only way this app finds a bid.
export function cancelBidTx(bid: BidObject, escrow: Escrowed[], receiptId?: string): Transaction {
  const tx = new Transaction();

  const release = tx.moveCall({
    target: `${BARTER_MODULE}::cancel`,
    typeArguments: [bid.requestedType],
    arguments: [tx.object(bid.id)],
  });
  settle(tx, release, escrow);
  if (receiptId) {
    tx.moveCall({ target: `${BARTER_MODULE}::destroy_receipt`, arguments: [tx.object(receiptId)] });
  }

  return tx;
}

// `reject` takes the targeted NFT by value, as proof of ownership, and hands it back.
export function rejectBidTx(
  bid: BidObject,
  targetNftId: string,
  escrow: Escrowed[],
  owner: string,
): Transaction {
  const tx = new Transaction();

  const [release, targetNft] = tx.moveCall({
    target: `${BARTER_MODULE}::reject`,
    typeArguments: [bid.requestedType],
    arguments: [tx.object(bid.id), tx.object(targetNftId)],
  });
  settle(tx, release, escrow);
  tx.transferObjects([targetNft], owner);

  return tx;
}
