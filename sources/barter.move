/// Escrowed NFT-for-NFT barter. A bid locks NFTs of any number of types, and SUI,
/// inside a shared `Bid`; accepting it swaps both sides in one transaction.
module nft_barter::barter;

use std::{ascii::String, type_name};
use sui::{balance::Balance, coin::Coin, dynamic_object_field as dof, event, sui::SUI};

// === Constants ===

/// The largest escrow a bid may hold. A transaction loads at most 500 dynamic field
/// objects, and a bid closes in one transaction: 400 leaves the closing transaction 100.
const MAX_OFFERED_NFTS: u64 = 400;

// === Errors ===

#[error(code = 0)]
const ENotBidder: vector<u8> = b"Only the bidder can cancel this bid.";
#[error(code = 1)]
const ENotTargetNft: vector<u8> = b"This bid asks for a specific NFT, and this is not it.";
#[error(code = 2)]
const EEmptyBid: vector<u8> = b"A bid must offer at least one NFT or some SUI.";
#[error(code = 3)]
const EBidNotTargeted: vector<u8> = b"Only a targeted bid can be rejected.";
#[error(code = 4)]
const ENotTargetNftOwner: vector<u8> = b"Only the owner of the targeted NFT can reject this bid.";
#[error(code = 5)]
const EEscrowNotEmpty: vector<u8> =
    b"Every escrowed NFT must be delivered before the bid finishes.";
#[error(code = 6)]
const ETooManyOfferedNfts: vector<u8> =
    b"A bid cannot escrow more NFTs than one transaction can release.";
#[error(code = 7)]
const ENoNftsToEscrow: vector<u8> = b"An escrow call must bring at least one NFT.";

// === Public Structs ===

/// An open offer of `offered_count` escrowed NFTs, of any types, plus `offered_sui`,
/// for one NFT of type `Requested`.
public struct Bid<phantom Requested: key + store> has key {
    id: UID,
    bidder: address,
    offered_count: u64,
    offered_sui: Balance<SUI>,
    /// When set, only this NFT is accepted and only its owner may reject; otherwise
    /// any NFT of type `Requested` is accepted.
    target_nft_id: Option<ID>,
}

/// The bidder's handle on a placed bid. It carries no authority: it only lets the
/// bidder's wallet list their bids without relying on event history.
public struct BidReceipt has key {
    id: UID,
    bid_id: ID,
}

/// A pointer to a bid, sent to the address of the NFT the bid targets. It stays with the
/// NFT across owners, so an NFT's bids can be listed without event history. Nothing can
/// delete it: it carries no authority and outlives its bid.
public struct BidNotice has key {
    id: UID,
    bid_id: ID,
}

/// Dynamic object field key of an escrowed NFT: the NFT's own ID.
public struct EscrowKey(ID) has copy, drop, store;

/// Hot potato: a bid still being composed. Only `place` consumes it, so a bid is
/// shared in the transaction that creates it and its escrow never grows afterwards.
public struct Draft<phantom Requested: key + store> {
    bid: Bid<Requested>,
}

/// Hot potato: a closed bid whose escrow is owed to `recipient`. Only `finish`
/// consumes it, and only after every escrowed NFT has been delivered.
public struct Release {
    uid: UID,
    remaining: u64,
    offered_sui: Balance<SUI>,
    recipient: address,
}

/// NFTs of one type entered a bid's escrow. With `BidPlaced`, it describes the
/// whole offer after the `Bid` is deleted.
public struct NftsEscrowed has copy, drop {
    bid_id: ID,
    nft_type: String,
    nft_ids: vector<ID>,
}

/// A bid opened. `requested_type` identifies the requested domain after the `Bid` is deleted.
public struct BidPlaced has copy, drop {
    bid_id: ID,
    requested_type: String,
    offered_count: u64,
    offered_sui: u64,
    target_nft_id: Option<ID>,
}

/// The escrow went to the sender and the NFT `nft_id` to the bidder.
public struct BidAccepted has copy, drop {
    bid_id: ID,
    nft_id: ID,
}

/// The bidder reclaimed the escrow.
public struct BidCancelled has copy, drop {
    bid_id: ID,
}

/// The targeted NFT's owner declined; the escrow returned to the bidder.
public struct BidRejected has copy, drop {
    bid_id: ID,
}

// === Public Functions: Placing ===

/// Starts the sender's bid for one NFT of type `Requested`, holding `offered_coin`.
/// The transaction adds NFTs with `escrow` and must end with `place`.
public fun new<Requested: key + store>(
    offered_coin: Coin<SUI>,
    target_nft_id: Option<ID>,
    ctx: &mut TxContext,
): Draft<Requested> {
    Draft {
        bid: Bid {
            id: object::new(ctx),
            bidder: ctx.sender(),
            offered_count: 0,
            offered_sui: offered_coin.into_balance(),
            target_nft_id,
        },
    }
}

/// Escrows `nfts`, all of type `Offered`, in the draft. Called once per offered type.
public fun escrow<Offered: key + store, Requested: key + store>(
    self: &mut Draft<Requested>,
    nfts: vector<Offered>,
) {
    assert!(!nfts.is_empty(), ENoNftsToEscrow);
    let bid = &mut self.bid;
    let offered_count = bid.offered_count + nfts.length();
    assert!(offered_count <= MAX_OFFERED_NFTS, ETooManyOfferedNfts);

    let nft_ids = nfts.map_ref!(|nft| object::id(nft));
    nfts.do!(|nft| dof::add(&mut bid.id, EscrowKey(object::id(&nft)), nft));
    bid.offered_count = offered_count;

    event::emit(NftsEscrowed {
        bid_id: bid.id.to_inner(),
        nft_type: type_name::with_defining_ids<Offered>().into_string(),
        nft_ids,
    });
}

/// Shares the composed bid, which opens it to acceptance, hands the bidder its
/// `BidReceipt` and marks the targeted NFT with a `BidNotice`. Aborts if the bid offers nothing.
public fun place<Requested: key + store>(self: Draft<Requested>, ctx: &mut TxContext) {
    let Draft { bid } = self;
    assert!(bid.offered_count > 0 || bid.offered_sui.value() > 0, EEmptyBid);

    let bid_id = bid.id.to_inner();
    event::emit(BidPlaced {
        bid_id,
        requested_type: type_name::with_defining_ids<Requested>().into_string(),
        offered_count: bid.offered_count,
        offered_sui: bid.offered_sui.value(),
        target_nft_id: bid.target_nft_id,
    });

    transfer::transfer(BidReceipt { id: object::new(ctx), bid_id }, bid.bidder);
    bid.target_nft_id.do_ref!(|target_nft_id| {
        transfer::transfer(BidNotice { id: object::new(ctx), bid_id }, target_nft_id.to_address());
    });
    transfer::share_object(bid);
}

// === Public Functions: Closing ===

/// Accepts the bid: `nft` goes to the bidder and the escrow is owed to the sender,
/// who must `deliver` every escrowed NFT and `finish` in the same transaction.
public fun accept<Requested: key + store>(
    self: Bid<Requested>,
    nft: Requested,
    ctx: &mut TxContext,
): Release {
    assert!(
        self.target_nft_id.is_none() || self.target_nft_id.contains(&object::id(&nft)),
        ENotTargetNft,
    );

    event::emit(BidAccepted { bid_id: self.id.to_inner(), nft_id: object::id(&nft) });
    transfer::public_transfer(nft, self.bidder);

    self.into_release(ctx.sender())
}

/// Cancels the bid: the escrow is owed back to the bidder. Only the bidder may cancel.
public fun cancel<Requested: key + store>(self: Bid<Requested>, ctx: &mut TxContext): Release {
    assert!(self.bidder == ctx.sender(), ENotBidder);

    event::emit(BidCancelled { bid_id: self.id.to_inner() });

    let bidder = self.bidder;
    self.into_release(bidder)
}

/// Declines a targeted bid: the escrow is owed back to the bidder. Taking `target_nft`
/// by value proves the sender owns it, which a reference to a frozen NFT would not;
/// the NFT is handed straight back.
public fun reject<Requested: key + store>(
    self: Bid<Requested>,
    target_nft: Requested,
): (Release, Requested) {
    assert!(self.target_nft_id.is_some(), EBidNotTargeted);
    assert!(self.target_nft_id.contains(&object::id(&target_nft)), ENotTargetNftOwner);

    event::emit(BidRejected { bid_id: self.id.to_inner() });

    let bidder = self.bidder;
    (self.into_release(bidder), target_nft)
}

/// Sends the escrowed NFTs `nft_ids`, all of type `Offered`, to the release's
/// recipient. Called once per offered type; the caller cannot redirect them.
public fun deliver<Offered: key + store>(self: &mut Release, nft_ids: vector<ID>) {
    let delivered_count = nft_ids.length();
    nft_ids.do!(|nft_id| {
        let nft = dof::remove<EscrowKey, Offered>(&mut self.uid, EscrowKey(nft_id));
        transfer::public_transfer(nft, self.recipient);
    });

    self.remaining = self.remaining - delivered_count;
}

/// Deletes the emptied bid and pays its SUI, if any, to the recipient.
/// Aborts while any NFT is still escrowed, so a bid closes whole or not at all.
public fun finish(self: Release, ctx: &mut TxContext) {
    assert!(self.remaining == 0, EEscrowNotEmpty);

    let Release { uid, offered_sui, recipient, .. } = self;
    uid.delete();

    if (offered_sui.value() > 0) {
        transfer::public_transfer(offered_sui.into_coin(ctx), recipient);
    } else {
        offered_sui.destroy_zero();
    }
}

// === Public Functions: Receipts ===

/// Deletes a receipt, for a bid that has closed. Deleting the receipt of a live bid
/// takes nothing from it: the bidder can still cancel, but must know the bid's ID.
public fun destroy_receipt(self: BidReceipt) {
    let BidReceipt { id, .. } = self;
    id.delete();
}

// === Private Functions ===

/// Unpacks the closed bid into a `Release` that owes its escrow to `recipient`.
fun into_release<Requested: key + store>(self: Bid<Requested>, recipient: address): Release {
    let Bid { id, offered_count, offered_sui, .. } = self;

    Release { uid: id, remaining: offered_count, offered_sui, recipient }
}

// === Test-Only Functions ===

#[test_only]
public fun max_offered_nfts(): u64 { MAX_OFFERED_NFTS }

#[test_only]
/// Whether `nft_id` sits in the bid's escrow, for custody assertions.
public fun is_escrowed<Requested: key + store>(self: &Bid<Requested>, nft_id: ID): bool {
    dof::exists(&self.id, EscrowKey(nft_id))
}

#[test_only]
public fun nfts_escrowed_fields(e: &NftsEscrowed): (ID, String, vector<ID>) {
    (e.bid_id, e.nft_type, e.nft_ids)
}

#[test_only]
public fun bid_placed_fields(e: &BidPlaced): (ID, String, u64, u64, Option<ID>) {
    (e.bid_id, e.requested_type, e.offered_count, e.offered_sui, e.target_nft_id)
}

#[test_only]
/// The ID of the bid a receipt points to.
public fun receipt_bid_id(self: &BidReceipt): ID { self.bid_id }

#[test_only]
/// The ID of the bid a notice points to.
public fun notice_bid_id(self: &BidNotice): ID { self.bid_id }

#[test_only]
public fun bid_accepted_fields(e: &BidAccepted): (ID, ID) { (e.bid_id, e.nft_id) }

#[test_only]
public fun bid_cancelled_id(e: &BidCancelled): ID { e.bid_id }

#[test_only]
public fun bid_rejected_id(e: &BidRejected): ID { e.bid_id }
