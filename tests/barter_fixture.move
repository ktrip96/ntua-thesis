/// Shared `test_scenario` fixture: three mock asset types plus wallet helpers,
/// so each test states only its own delta.
#[test_only]
module nft_barter::barter_fixture;

use std::unit_test::destroy;
use sui::{coin::{Self, Coin}, sui::SUI, test_scenario::{Self as ts, Scenario}};
use nft_barter::barter::{Self, Bid, BidNotice, BidReceipt, Release};

// === Constants ===

const ALICE: address = @0xA11CE;
const BOB: address = @0xB0B;

public fun alice(): address { ALICE }

public fun bob(): address { BOB }

// === Test-Only Types ===

/// A `key + store` asset offered in bids.
public struct Sword has key, store { id: UID }

/// A second offered asset type, so one bid escrows two types.
public struct Shield has key, store { id: UID }

/// A `key + store` asset requested by bids.
public struct Helmet has key, store { id: UID }

/// The IDs a bid placed by `place_bid` holds in escrow, by type.
public struct Offer has copy, drop {
    sword_ids: vector<ID>,
    shield_ids: vector<ID>,
}

/// Hot-potato fixture; `end` is the only way to drop it.
public struct BarterFixture { scenario: Scenario }

// === Test-Only Functions ===

public fun start(sender: address): BarterFixture {
    BarterFixture { scenario: ts::begin(sender) }
}

public fun end(self: BarterFixture) {
    let BarterFixture { scenario } = self;
    scenario.end();
}

/// Advances to a transaction from `sender` and runs `body` inside it.
public macro fun next_tx($self: &mut BarterFixture, $sender: address, $body: |&mut BarterFixture|) {
    let fixture = $self;
    fixture.scenario_mut().next_tx($sender);
    $body(fixture);
}

public macro fun ctx($self: &mut BarterFixture): &mut TxContext {
    let fixture = $self;
    fixture.scenario_mut().ctx()
}

public fun scenario_mut(self: &mut BarterFixture): &mut Scenario {
    &mut self.scenario
}

public fun swords(self: &mut BarterFixture, count: u64): vector<Sword> {
    vector::tabulate!(count, |_| Sword { id: object::new(self.scenario.ctx()) })
}

public fun shields(self: &mut BarterFixture, count: u64): vector<Shield> {
    vector::tabulate!(count, |_| Shield { id: object::new(self.scenario.ctx()) })
}

public fun new_helmet(self: &mut BarterFixture): Helmet {
    Helmet { id: object::new(self.scenario.ctx()) }
}

/// Mints a helmet into `owner`'s wallet and returns its ID.
public fun helmet_owned_by(self: &mut BarterFixture, owner: address): ID {
    let helmet = self.new_helmet();
    let helmet_id = helmet.id.to_inner();
    transfer::public_transfer(helmet, owner);

    helmet_id
}

public fun sui(self: &mut BarterFixture, amount: u64): Coin<SUI> {
    coin::mint_for_testing(amount, self.scenario.ctx())
}

/// Places the sender's bid for helmets: new, one `escrow` per offered type, place.
public fun place_bid(
    self: &mut BarterFixture,
    sword_count: u64,
    shield_count: u64,
    sui_amount: u64,
    target_nft_id: Option<ID>,
): Offer {
    let swords = self.swords(sword_count);
    let shields = self.shields(shield_count);
    let offer = Offer {
        sword_ids: swords.map_ref!(|sword| object::id(sword)),
        shield_ids: shields.map_ref!(|shield| object::id(shield)),
    };

    let offered_coin = self.sui(sui_amount);
    let mut draft = barter::new<Helmet>(offered_coin, target_nft_id, self.scenario.ctx());
    if (swords.is_empty()) swords.destroy_empty() else draft.escrow(swords);
    if (shields.is_empty()) shields.destroy_empty() else draft.escrow(shields);
    draft.place(self.scenario.ctx());

    offer
}

/// Delivers the whole `offer` from `release`, one call per type, and finishes it.
public fun settle(self: &mut BarterFixture, mut release: Release, offer: Offer) {
    release.deliver<Sword>(offer.sword_ids);
    release.deliver<Shield>(offer.shield_ids);
    release.finish(self.scenario.ctx());
}

public fun sword_ids(self: &Offer): vector<ID> { self.sword_ids }

public fun shield_ids(self: &Offer): vector<ID> { self.shield_ids }

public fun take_bid(self: &BarterFixture): Bid<Helmet> {
    self.scenario.take_shared()
}

public fun take_helmet(self: &BarterFixture): Helmet {
    self.scenario.take_from_sender()
}

public fun take_receipt(self: &BarterFixture): BidReceipt {
    self.scenario.take_from_sender()
}

public fun has_receipt(self: &BarterFixture): bool {
    self.scenario.has_most_recent_for_sender<BidReceipt>()
}

/// Takes the notice that sits at the address of the NFT `nft_id`.
public fun take_notice_on(self: &BarterFixture, nft_id: ID): BidNotice {
    self.scenario.take_from_address(nft_id.to_address())
}

public fun return_notice_to(_self: &BarterFixture, notice: BidNotice, nft_id: ID) {
    ts::return_to_address(nft_id.to_address(), notice);
}

public fun has_notice_on(_self: &BarterFixture, nft_id: ID): bool {
    ts::has_most_recent_for_address<BidNotice>(nft_id.to_address())
}

/// Number of swords in the current sender's wallet.
public fun sword_count(self: &BarterFixture): u64 {
    self.scenario.ids_for_sender<Sword>().length()
}

public fun shield_count(self: &BarterFixture): u64 {
    self.scenario.ids_for_sender<Shield>().length()
}

public fun helmet_count(self: &BarterFixture): u64 {
    self.scenario.ids_for_sender<Helmet>().length()
}

public fun has_bid(_self: &BarterFixture): bool {
    ts::has_most_recent_shared<Bid<Helmet>>()
}

/// Takes the sender's SUI coin, returns its value and destroys it.
public fun sui_received(self: &BarterFixture): u64 {
    let received: Coin<SUI> = self.scenario.take_from_sender();
    let amount = received.value();
    destroy(received);

    amount
}

public fun has_sui(self: &BarterFixture): bool {
    self.scenario.has_most_recent_for_sender<Coin<SUI>>()
}
